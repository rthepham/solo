// Shared bot code for the simulators (tools/sim.js, tools/match.js). Doesn't change the game.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.join(__dirname, '..');
globalThis.window = globalThis;
for (const f of ['js/cards-data.js', 'js/rng.js', 'js/engine.js', 'js/effects.js', 'js/decks.js'])
  vm.runInThisContext(fs.readFileSync(path.join(root, f), 'utf8'), { filename: f });
const H = Solo._;

// Small seeded RNG for the bots' own random picks.
let rs = 1;
const seedBots = seed => { rs = 1; for (const ch of String(seed)) rs = (rs * 31 + ch.charCodeAt(0)) >>> 0; };
const rnd = () => { rs = (rs * 1664525 + 1013904223) >>> 0; return rs / 4294967296; };
const pickRand = a => a[Math.floor(rnd() * a.length)];

// ---------------------------------------------------------------- bot
// How much the chooser likes a card being picked: opponent's cards high value first
// (flip / discard targets), own cards low value first (costs, discards).
function cardScore(s, chooser, uid) {
  const c = H.findUid(s, uid);
  if (!c) return 0;
  const loc = H.where(s, c);
  const v = H.valueOf(s, c);
  const theirs = loc ? loc.p !== chooser : c.owner !== chooser;
  return theirs ? v : -v;
}

const SABOTAGE = ['K2-ink', 'K6-ink', 'K8-ink'];

function answer(s, attempt) {
  const p = s.pending.player, req = s.pending.request;
  if (/^Reset:/.test(req.prompt)) return [];
  if (/^Mulligan/.test(req.prompt)) return false;
  if (req.kind === 'number') return req.max;
  // Planting a card in the opponent's combo: sabotage cards first, then a color the
  // opponent's character doesn't use (it blocks their next play), then the lowest number.
  if (/into your opponent's combo$/.test(req.prompt) && req.kind === 'one' && !attempt) {
    const oppColor = Solo.DATA[s.players[1 - p].character].color;
    const plantScore = o => {
      const c = H.findUid(s, o.value);
      if (!c) return -999;
      const d = Solo.def(c);
      const colors = [d.color].concat(d.alsoColors || []);
      return (SABOTAGE.includes(c.id) ? 100 : 0) + (colors.includes(oppColor) ? 0 : 50) - d.number;
    };
    return req.options.filter(o => typeof o.value === 'number').sort((a, b) => plantScore(b) - plantScore(a))[0].value;
  }                 // "spend any amount" etc.: spend it all
  const cardOpts = req.options.filter(o => typeof o.value === 'number');
  if (req.kind === 'one') {
    if (req.options.some(o => o.value === true)) return attempt ? false : true;   // yes/no: say yes
    if (!cardOpts.length) return req.options[0].value;
    if (attempt) return pickRand(req.options).value;
    return cardOpts.slice().sort((a, b) => cardScore(s, p, b.value) - cardScore(s, p, a.value))[0].value;
  }
  // many: fewest allowed, best-scored first; random subsets if the first try is rejected
  const sorted = cardOpts.slice().sort((a, b) => cardScore(s, p, b.value) - cardScore(s, p, a.value)).map(o => o.value);
  if (!attempt) return sorted.slice(0, req.min);
  const n = req.min + Math.floor(rnd() * (Math.min(req.max, sorted.length) - req.min + 1));
  return sorted.slice().sort(() => rnd() - 0.5).slice(0, n);
}

function resolve(s) {
  let guard = 0;
  while (s.pending) {
    let ok = false;
    for (let attempt = 0; attempt < 60 && !ok; attempt++) {
      const r = Solo.apply(s, { type: 'choose', player: s.pending.player, value: answer(s, attempt) });
      if (r.ok) { s = r.state; ok = true; }
    }
    if (!ok) throw new Error('Bot stuck on prompt: ' + s.pending.request.prompt);
    if (++guard > 500) throw new Error('Too many prompts');
  }
  return s;
}

function chooseAction(s) {
  const me = s.turn, op = 1 - me;
  const mine = H.clashTotal(s, me), theirs = H.clashTotal(s, op);
  const oppEngaged = s.lastAction && s.lastAction.type === 'engage' && s.lastAction.player === op;
  if (oppEngaged && mine > theirs) return { type: 'engage', player: me, count: 2 };   // winning clash: take it
  const playable = s.players[me].hand.filter(c => Solo.canPlay(s, me, c.uid).ok);
  if (playable.length) {
    playable.sort((a, b) => Solo.def(b).number - Solo.def(a).number || rnd() - 0.5);
    return { type: 'play', player: me, uid: playable[0].uid };
  }
  return { type: 'engage', player: me, count: 2 };
}

// ---------------------------------------------------------------- one game
// policies: one action-picker per seat (default: the simple bot for both).
function playGame(chars, decks, seed, policies = [chooseAction, chooseAction]) {
  let s = Solo.newGame({ seed, players: [{ character: chars[0], deck: decks[0] }, { character: chars[1], deck: decks[1] }] });
  s = resolve(Solo.apply(s, { type: 'start' }).state);
  for (let n = 0; n < 3000 && s.phase !== 'over'; n++) {
    const r = Solo.apply(s, policies[s.turn](s));
    if (!r.ok) throw new Error('Bot action rejected: ' + r.error);
    s = resolve(r.state);
  }
  return { winner: s.phase === 'over' ? s.winner : 'timeout', rounds: s.round, life: s.players.map(p => p.life) };
}

// ---------------------------------------------------------------- look-ahead bot
// For each legal move, plays `rollouts` pretend games to the end (simple bot on both
// sides) and picks the move that won most often. It doesn't see hidden cards: before
// each pretend game the opponent's hand + deck are shuffled together and redealt,
// and its own deck is shuffled.
function candidates(s) {
  const me = s.turn, out = [], seen = new Set();
  for (const c of s.players[me].hand) {
    if (seen.has(c.id) || !Solo.canPlay(s, me, c.uid).ok) continue;
    seen.add(c.id);
    out.push({ type: 'play', player: me, uid: c.uid });
  }
  for (const c of Solo.feintable(s, me)) out.push({ type: 'feint', player: me, uid: c.uid });
  out.push({ type: 'engage', player: me, count: 2 });
  return out;
}

function determinize(s, me) {
  const d = H.clone(s);
  const op = d.players[1 - me];
  const pool = op.hand.concat(op.deck);
  d.rng = (rnd() * 4294967296) >>> 0;
  const holder = { rng: d.rng };
  Solo.RNG.shuffle(holder, pool);
  op.hand = pool.slice(0, op.hand.length);
  op.deck = pool.slice(op.hand.length);
  Solo.RNG.shuffle(holder, d.players[me].deck);
  d.rng = (rnd() * 4294967296) >>> 0;
  return d;
}

function rollout(s, me) {
  for (let n = 0; n < 1500 && s.phase !== 'over'; n++) {
    const r = Solo.apply(s, chooseAction(s));
    if (!r.ok) return 0.5;
    s = resolve(r.state);
  }
  return s.phase !== 'over' || s.winner === 'draw' ? 0.5 : (s.winner === me ? 1 : 0);
}

function lookahead(rollouts) {
  return function (s) {
    const me = s.turn;
    const moves = candidates(s);
    if (moves.length === 1) return moves[0];
    let best = moves[0], bestScore = -1;
    for (const m of moves) {
      let total = 0;
      for (let i = 0; i < rollouts; i++) {
        const r = Solo.apply(determinize(s, me), m);
        if (!r.ok) { total = -1; break; }
        total += rollout(resolve(r.state), me);
      }
      if (total > bestScore) { bestScore = total; best = m; }
    }
    return best;
  };
}

module.exports = { Solo, H, rnd, pickRand, seedBots, answer, resolve, chooseAction, playGame, lookahead };
