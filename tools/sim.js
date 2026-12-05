// Bot-vs-bot simulator for balance checks. Doesn't change the game.
// Usage (from the repo root):  node tools/sim.js [games] [seed]
//
// Each game: two random characters, each with a random one-color deck
// (20 random cards of its color, 2 copies each). Simple bots play.
// Reports win rates per character and per card ("win rate when in deck").
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.join(__dirname, '..');
globalThis.window = globalThis;
for (const f of ['js/cards-data.js', 'js/rng.js', 'js/engine.js', 'js/effects.js', 'js/decks.js'])
  vm.runInThisContext(fs.readFileSync(path.join(root, f), 'utf8'), { filename: f });
const H = Solo._;

const GAMES = +process.argv[2] || 2000;
const SEED = process.argv[3] || 'sim';

// Small seeded RNG for the bots' own random picks.
let rs = 1;
for (const ch of SEED) rs = (rs * 31 + ch.charCodeAt(0)) >>> 0;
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

function answer(s, attempt) {
  const p = s.pending.player, req = s.pending.request;
  if (/^Reset:/.test(req.prompt)) return [];
  if (/^Mulligan/.test(req.prompt)) return false;
  if (req.kind === 'number') return req.max;                 // "spend any amount" etc.: spend it all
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
function playGame(chars, decks, seed) {
  let s = Solo.newGame({ seed, players: [{ character: chars[0], deck: decks[0] }, { character: chars[1], deck: decks[1] }] });
  s = resolve(Solo.apply(s, { type: 'start' }).state);
  for (let n = 0; n < 3000 && s.phase !== 'over'; n++) {
    const r = Solo.apply(s, chooseAction(s));
    if (!r.ok) throw new Error('Bot action rejected: ' + r.error);
    s = resolve(r.state);
  }
  return { winner: s.phase === 'over' ? s.winner : 'timeout', rounds: s.round, life: s.players.map(p => p.life) };
}

// ---------------------------------------------------------------- run
const chars = Solo.CHARACTERS.map(c => c.id);
const stat = () => ({ games: 0, wins: 0, draws: 0 });
const byChar = {}, byCard = {}, byColor = {};
chars.forEach(c => { byChar[c] = stat(); });
let timeouts = 0, errors = 0, rounds = 0, decided = 0;
const t0 = Date.now();
for (let g = 0; g < GAMES; g++) {
  const pair = [pickRand(chars), pickRand(chars)];
  const decks = pair.map((c, i) => Solo.buildDeck(`${SEED}-${g}-${i}`, c, 'mono'));
  let res;
  try { res = playGame(pair, decks, `${SEED}-${g}`); }
  catch (e) { errors++; if (errors <= 3) console.log(`game ${g} error: ${e.message}`); continue; }
  if (res.winner === 'timeout') { timeouts++; continue; }
  rounds += res.rounds; decided++;
  [0, 1].forEach(i => {
    const color = Solo.DATA[pair[i]].color;
    const add = st => { st.games++; if (res.winner === i) st.wins++; else if (res.winner === 'draw') st.draws++; };
    add(byChar[pair[i]]);
    add(byColor[color] = byColor[color] || stat());
    for (const id of new Set(decks[i])) add(byCard[id] = byCard[id] || stat());
  });
}

const pct = st => st.games ? ((st.wins + st.draws / 2) / st.games * 100).toFixed(1) + '%' : '-';
const name = id => Solo.DATA[id].color + ' ' + (Solo.DATA[id].kind === 'number' ? Solo.DATA[id].number + ' ' : '') + Solo.DATA[id].name;
console.log(`${GAMES} games (${decided} finished, ${timeouts} timeouts, ${errors} errors), avg ${(rounds / decided).toFixed(1)} rounds, ${((Date.now() - t0) / 1000).toFixed(0)}s\n`);
console.log('COLORS (win rate; draws count half)');
Object.entries(byColor).sort((a, b) => b[1].wins / b[1].games - a[1].wins / a[1].games).forEach(([c, st]) => console.log(`  ${c.padEnd(8)} ${pct(st).padStart(6)}  (${st.games} games)`));
console.log('\nCHARACTERS');
Object.entries(byChar).sort((a, b) => (b[1].wins + b[1].draws / 2) / b[1].games - (a[1].wins + a[1].draws / 2) / a[1].games)
  .forEach(([c, st]) => console.log(`  ${name(c).padEnd(26)} ${pct(st).padStart(6)}  (${st.games} games)`));
console.log('\nCARDS: win rate when in the deck, minus its color\'s overall win rate (top and bottom 12)');
const rel = Object.entries(byCard).map(([id, st]) => {
  const cs = byColor[Solo.DATA[id].color];
  return [id, ((st.wins + st.draws / 2) / st.games - (cs.wins + cs.draws / 2) / cs.games) * 100, st];
}).sort((a, b) => b[1] - a[1]);
const line = ([id, d, st]) => console.log(`  ${name(id).padEnd(30)} ${(d >= 0 ? '+' : '') + d.toFixed(1)} pts  (${pct(st)}, ${st.games} games)`);
rel.slice(0, 12).forEach(line);
console.log('  ...');
rel.slice(-12).forEach(line);
