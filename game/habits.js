// Strategy questions: change one habit of the Advanced player (smart.js) and see how the changed player scores
// against the usual one, in duplicate matches (duplicate.js) on the rules being played now.
// Run with: node game/habits.js [pairs]   → game/results/habits-fun.md
// Above 50% means the change helps; the margin is a 95% range.

const fs = require('fs');
const path = require('path');
const R = require('./rules.js');
const { match } = require('./duplicate.js');
const { VARIANTS } = require('./variants.js');

const QUESTIONS = [
  ['Stealing', [
    ['Steal whenever you can', { stealBonus: 1000 }],
    ['Never steal (except to go out)', { stealBonus: -1000 }],
    ['Prefer laying down your own meld to stealing', { stealBonus: 2, meldBonus: 16 }],
    ['Don’t keep cards just because they could steal', { steal: 0, stealReady: 0 }],
    ['Keep steal cards even more', { steal: 4, stealReady: 12 }],
  ]],
  ['Laying down melds', [
    ['Lay a meld down as soon as you have it', { meldBonus: 1000, exposure: 0 }],
    ['Never lay down a meld (only steal, or meld to go out)', { meldBonus: -1000 }],
    ['Don’t worry how easily a meld can be stolen', { exposure: 0 }],
    ['Worry more about melds being stolen', { exposure: 5 }],
  ]],
  ['The discard pile', [
    ['Never take from the discard pile', { takeAt: 99 }],
    ['Take any discard that helps at all', { takeAt: 0.5 }],
    ['Take only a discard that makes a set or steals', { takeAt: 6 }],
  ]],
  ['Discarding', [
    ['Don’t mind discarding cards that fit your own melds', { danger: 0 }],
    ['Never discard a card that fits your own melds if you can help it', { danger: 12 }],
    ['Ignore what the opponent picked up', { pickedNear: 0 }],
    ['Watch what the opponent picked up more closely', { pickedNear: 8 }],
    ['Discard ranks the opponent threw away themselves', { theirDiscards: 2 }],
    ['…more strongly', { theirDiscards: 5 }],
  ]],
  ['Building melds', [
    ['Prefer sets (keep pairs)', { set: 6, run1: 3, run2: 1 }],
    ['Prefer runs (keep cards in sequence)', { set: 2.5, run1: 5, run2: 2.5 }],
    ['Don’t keep cards that are one gap from a run', { run2: 0 }],
  ]],
];

(async () => {
  const pairs = Number(process.argv[2] ?? 3000);
  const cfg = { ...R.BASE, ...VARIANTS.find(v => v.name === 'fun').changes, maxTurns: 600 };
  const lines = ['# Strategy questions (Rum-Runner, the rules being played now)', '',
    `Each row changes one habit of the Advanced player and plays the changed player against the usual one: ${pairs} deals,`,
    'each played twice with the players swapping seats (duplicate.js). Above 50% means the change helps.', ''];
  for (const [topic, rows] of QUESTIONS) {
    lines.push(`## ${topic}`, '', '| Habit | Score vs the usual Advanced | ±95% | (ordinary games ±) | Turns |', '|---|---|---|---|---|');
    for (const [label, w] of rows) {
      const r = await match(cfg, `smart:${JSON.stringify(w)}`, 'smart', pairs);
      const row = `| ${label} | ${(100 * r.score).toFixed(1)}% | ${(100 * r.margin).toFixed(1)} | ${(100 * r.ordinaryMargin).toFixed(1)} | ${r.turns.toFixed(0)} |`;
      console.log(row);
      lines.push(row);
    }
    lines.push('');
  }
  fs.writeFileSync(path.join(__dirname, 'results', 'habits-fun.md'), lines.join('\n') + '\n');
})();
