// Compares Rum-Runner's Casual, Advanced and Expert players (levels.js) with Ur's Casual, Advanced and Expert.
// Run with: node game/compare-levels.js [variant]   → game/results/levels-<variant>.md
//
// The levels aren't defined the same way. Ur's are tuned to give up 8, 18 and 40 points of winning chance a game
// against perfect play. Rum-Runner has no perfect play to measure against, so its levels are three strategies:
// the rule of thumb, the smarter rule of thumb, and look-ahead.

const fs = require('fs');
const path = require('path');
const { analyse } = require('./lib/measures.js');
const { loadGames, resultsFile } = require('./lib/results.js');

const variant = process.argv[2] ?? 'current';
const rr = JSON.parse(fs.readFileSync(path.join(__dirname, 'results', `levels-${variant}.json`), 'utf8'));
const urGaps = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'results', 'ur', 'skill-gap.json'), 'utf8'));
const ur = Object.fromEntries(['casual', 'strong', 'expert'].map(l => [l, analyse(loadGames(resultsFile('ur', `${l}-vs-${l}`))).summary]));

const num = x => parseFloat(String(x));
const MEASURES = [
  ['Turns (Ur: moves)', s => num(s['Moves (average)']), x => x.toFixed(0)],
  ['Excitement (points of swing)', s => num(s['Excitement (points of swing)']), x => x.toFixed(0)],
  ['Share of excitement in the last quarter', s => 100 * num(s['Excitement in the last quarter']) / num(s['Excitement (points of swing)']), x => x.toFixed(0) + '%'],
  ['Biggest single swing', s => num(s['Biggest single swing (average)']), x => x.toFixed(0) + ' pts'],
  ['Lead changes', s => num(s['Lead changes']), x => x.toFixed(1)],
  ['Lead changes in the last quarter', s => num(s['Lead changes in the last quarter']), x => x.toFixed(1)],
  ['Winner behind in the last 10%', s => num(s['Winner behind in the last 10%']), x => x.toFixed(0) + '%'],
  ['Lost after reaching 90%', s => num(s['Lost after reaching 90%']), x => x.toFixed(1) + '%'],
  ['Winner was at 20% or less (comeback)', s => num(s['Winner was at 20% or less']), x => x.toFixed(0) + '%'],
  ['Result still open at 90% of the way', s => num(s['Doubt at 90% of the way']), x => x.toFixed(0) + '%'],
];

const lines = [];
lines.push(`# Rum-Runner (${rr.label}) and Ur, by player level`, '');
lines.push('## Drama: games between equal players', '');
lines.push('| | Ur Casual | Rum-Runner Casual | Ur Advanced | Rum-Runner Advanced | Ur Expert | Rum-Runner Expert |');
lines.push('|---|---|---|---|---|---|---|');
for (const [label, get, fmt] of MEASURES) {
  const cell = s => s ? fmt(get(s)) : '–';
  lines.push(`| ${label} | ${cell(ur.casual)} | ${cell(rr.same.casual?.drama)} | ${cell(ur.strong)} | ${cell(rr.same.advanced?.drama)} | ${cell(ur.expert)} | ${cell(rr.same.expert?.drama)} |`);
}
lines.push('');
lines.push('## Skill: how often the better player wins', '');
lines.push('| | Ur | Rum-Runner |', '|---|---|---|');
const g = (b, w) => urGaps.find(x => x.better === b && x.worse === w);
const rs = k => rr.skill[k] ? `${rr.skill[k].score}% ±${rr.skill[k].margin}` : '–';
lines.push(`| Expert vs Advanced | ${(100 * g('expert', 'strong').score).toFixed(1)}% | ${rs('expert-advanced')} |`);
lines.push(`| Advanced vs Casual | ${(100 * g('strong', 'casual').score).toFixed(1)}% | ${rs('advanced-casual')} |`);
lines.push(`| Expert vs Casual | ${(100 * g('expert', 'casual').score).toFixed(1)}% | ${rs('expert-casual')} |`);
lines.push('| Perfect play vs the rule of thumb | 79% ("Hold the middle") | – (no perfect play) |');
lines.push('');
lines.push('## Rum-Runner games between equal players', '');
lines.push('| | Turns | Melds a game | Steals a game | First player wins | Unfinished | Chances off by up to |', '|---|---|---|---|---|---|---|');
for (const [l, name] of [['casual', 'Casual'], ['advanced', 'Advanced'], ['expert', 'Expert']]) {
  const s = rr.same[l];
  if (s) lines.push(`| ${name} | ${s.turns} | ${s.melds} | ${s.steals} | ${s.firstWins}% | ${s.stalls}% | ${s.calibration} pts |`);
}
const md = lines.join('\n') + '\n';
fs.writeFileSync(path.join(__dirname, 'results', `levels-${variant}.md`), md);
console.log(md);
