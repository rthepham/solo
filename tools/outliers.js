// Smart bot vs smart bot checks for one group. Doesn't change the game.
// Usage (from the repo root):  node tools/outliers.js <group> [pairs] [rollouts] [seed]
//   group = a character id (e.g. C-leo): its one-color deck vs a random other character's
//   group = blocker:<character>: the Black blocker deck vs a random non-Black character's deck
//   group = black:<character>: a random Black deck vs a random non-Black character's deck (comparison)
//   group = vs:<char>=<deck>,<char>=<deck>: a fixed matchup; deck = blocker | tuned | random
//     (tuned = the 20 cards of that color that won most in tools/sim.js runs, 2 copies each)
//   group = lifefinisher: a Green deck with 2 Life Finishers vs the same deck with them swapped out (same character)
// Each pairing is played twice with seats swapped. Reports the group's win rate (draws count half).
'use strict';
const { Solo, pickRand, seedBots, playGame, lookahead } = require('./bots.js');
const GROUP = process.argv[2], PAIRS = +process.argv[3] || 40, ROLL = +process.argv[4] || 12, SEED = process.argv[5] || 'out';
seedBots(SEED + GROUP);
const smart = lookahead(ROLL);
const chars = Solo.CHARACTERS.map(c => c.id);
const greens = Solo.NUMBERS.filter(c => c.color === 'Green' && c.id !== 'G9-life').map(c => c.id);
// Black blocker build: 4 planters, 3 sabotage cards, Ink Jab, cheap Black filler (20 cards x2).
const BLOCKER = ['K2-umbra', 'K3-ink', 'K4-death', 'K6-death', 'K2-ink', 'K6-ink', 'K8-ink', 'K1-ink',
  'K1-umbra', 'K1-death', 'K2-death', 'K3-umbra', 'K3-death', 'K4-umbra', 'K4-ink', 'K7-umbra', 'K7-ink',
  'K8-umbra', 'K8-death', 'K9-umbra'];
// Tuned decks: top 20 cards of each color by simple-bot sim stats (40,000 games, 2026-12-09).
const TUNED = {"Yellow": ["Y8-sun", "Y9-sun", "Y7-sun", "Y9-lion", "Y1-lion", "Y9-flash", "Y8-flash", "Y3-flash", "Y2-lion", "Y3-lion", "Y7-flash", "Y2-sun", "Y1-flash", "Y4-flash", "Y7-lion", "Y3-sun", "Y4-lion", "Y2-flash", "Y6-flash", "Y5-flash"], "Blue": ["U8-check", "U9-river", "U2-check", "U9-cyber", "U2-cyber", "U1-check", "U4-cyber", "U6-check", "U4-river", "U3-check", "U4-check", "U8-cyber", "U2-river", "U7-check", "U5-cyber", "U7-cyber", "U7-river", "U1-cyber", "U9-check", "U3-cyber"], "Green": ["G9-life", "G9-mantis", "G2-life", "G9-forest", "G3-mantis", "G2-forest", "G8-forest", "G1-life", "G6-life", "G3-forest", "G4-mantis", "G6-forest", "G4-life", "G8-mantis", "G4-forest", "G2-mantis", "G1-mantis", "G1-forest", "G7-mantis", "G5-forest"]};
const deckFor = (ch, kind, seed) => {
  if (kind === 'blocker') return BLOCKER.concat(BLOCKER);
  if (kind === 'tuned') { const l = TUNED[Solo.DATA[ch].color]; return l.concat(l); }
  return Solo.buildDeck(seed, ch, 'mono');
};
let score = 0, games = 0;
const t0 = Date.now();
for (let g = 0; g < PAIRS; g++) {
  let pair, decks;
  if (GROUP === 'lifefinisher') {
    const ch = pickRand(['C-forest', 'C-young', 'C-jack']);
    pair = [ch, ch];
    const base = Solo.buildDeck(`${SEED}-${g}`, ch, 'mono').filter(id => id !== 'G9-life');
    const with2 = base.slice(0, 38).concat(['G9-life', 'G9-life']);
    const spare = greens.filter(id => !base.includes(id));
    const without = base.slice(0, 38).concat(spare.length ? [spare[0], spare[0]] : base.slice(38, 40));
    decks = [with2, without.length === 40 ? without : base.slice(0, 40)];
  } else if (GROUP.startsWith('vs:')) {
    const sides = GROUP.slice(3).split(',').map(x => x.split('='));
    pair = sides.map(x => x[0]);
    decks = sides.map((x, i) => deckFor(x[0], x[1], `${SEED}-${g}-${i}`));
  } else if (/^(blocker|black):/.test(GROUP)) {
    const ch = GROUP.split(':')[1];
    let other; do other = pickRand(chars); while (Solo.DATA[other].color === 'Black');
    pair = [ch, other];
    decks = [GROUP.startsWith('blocker') ? BLOCKER.concat(BLOCKER) : Solo.buildDeck(`${SEED}-${g}-0`, ch, 'mono'),
             Solo.buildDeck(`${SEED}-${g}-1`, other, 'mono')];
  } else {
    let other; do other = pickRand(chars); while (other === GROUP);
    pair = [GROUP, other];
    decks = pair.map((c, i) => Solo.buildDeck(`${SEED}-${g}-${i}`, c, 'mono'));
  }
  // seat swap: the group's side plays first seat, then second seat
  for (const swap of [false, true]) {
    const P = swap ? [pair[1], pair[0]] : pair, D = swap ? [decks[1], decks[0]] : decks;
    const res = playGame(P, D, `${SEED}-${g}-${swap}`, [smart, smart]);
    const me = swap ? 1 : 0;
    score += res.winner === me ? 1 : (res.winner === 'draw' || res.winner === 'timeout' ? 0.5 : 0);
    games++;
  }
}
console.log(`${GROUP}: ${(score / games * 100).toFixed(1)}% over ${games} games (${ROLL} pretend games per move), ${((Date.now() - t0) / 60000).toFixed(1)} min`);
