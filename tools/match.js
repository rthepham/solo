// Look-ahead bot vs simple bot. Each deck pair is played twice with seats swapped,
// so neither bot gets the better deck or seat more often.
// Usage (from the repo root):  node tools/match.js [pairs] [rollouts] [seed]
'use strict';
const { Solo, pickRand, seedBots, playGame, chooseAction, lookahead } = require('./bots.js');
const PAIRS = +process.argv[2] || 20, ROLL = +process.argv[3] || 20, SEED = process.argv[4] || 'match';
seedBots(SEED);
const smart = lookahead(ROLL);
const chars = Solo.CHARACTERS.map(c => c.id);
let wins = 0, losses = 0, draws = 0;
const t0 = Date.now();
for (let g = 0; g < PAIRS; g++) {
  const pair = [pickRand(chars), pickRand(chars)];
  const decks = pair.map((c, i) => Solo.buildDeck(`${SEED}-${g}-${i}`, c, 'mono'));
  for (const smartSeat of [0, 1]) {
    const pol = smartSeat === 0 ? [smart, chooseAction] : [chooseAction, smart];
    const res = playGame(pair, decks, `${SEED}-${g}`, pol);
    if (res.winner === smartSeat) wins++; else if (res.winner === 'draw' || res.winner === 'timeout') draws++; else losses++;
  }
  process.stdout.write(`\r${(g + 1) * 2} games: look-ahead ${wins} wins, ${losses} losses, ${draws} draws`);
}
const n = wins + losses + draws;
console.log(`\nLook-ahead bot win rate: ${((wins + draws / 2) / n * 100).toFixed(1)}% over ${n} games (${ROLL} pretend games per move), ${((Date.now() - t0) / 1000).toFixed(0)}s`);
