// Bot-vs-bot simulator for balance checks. Doesn't change the game.
// Usage (from the repo root):  node tools/sim.js [games] [seed]
//
// Each game: two random characters, each with a random one-color deck
// (20 random cards of its color, 2 copies each). Simple bots play.
// Reports win rates per character and per card ("win rate when in deck").
'use strict';
const { Solo, pickRand, seedBots, playGame } = require('./bots.js');
const fs_ = require('fs');

const GAMES = +process.argv[2] || 2000;
const SEED = process.argv[3] || 'sim';
seedBots(SEED);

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

// Optional: save every card's relative score for deck building (SIM_JSON=path).
if (process.env.SIM_JSON) fs_.writeFileSync(process.env.SIM_JSON, JSON.stringify(Object.fromEntries(rel.map(([id, d, st]) => [id, { delta: d, games: st.games }])), null, 1));
