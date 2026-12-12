// Tabulates every measured Rum-Runner variant (game/results/*.json) against Ur's Advanced players, and writes
// game/results/summary.md. Run with: node game/compare.js
//
// Distance from Ur: how far each measure is from Ur's, in units of a difference that matters, averaged.
//   Drama: winner behind in the last 10% (10 pts), result open at 90% (10 pts), share of excitement in the last
//          quarter (10 pts), lost after reaching 90% (3 pts), winner was at 20% or less (5 pts).
//   Skill: the look-ahead player's score against the rule of thumb (lookahead.js), against Ur's Perfect Play vs
//          "Hold the middle", 79% (5 pts).
//   Length: turns per game with Advanced players, against Ur's 165 (each 25% longer or shorter counts 1).
// 0 is identical to Ur; about 1 means typically one "difference that matters" away.

const fs = require('fs');
const path = require('path');
const { analyse } = require('./lib/measures.js');
const { loadGames, resultsFile } = require('./lib/results.js');

const DIR = path.join(__dirname, 'results');
const num = s => parseFloat(String(s));

function measuresOf(summary, skill) {
  return {
    behind10: num(summary['Winner behind in the last 10%']),
    open90: num(summary['Doubt at 90% of the way']),
    lateShare: 100 * num(summary['Excitement in the last quarter']) / num(summary['Excitement (points of swing)']),
    lost90: num(summary['Lost after reaching 90%']),
    comeback20: num(summary['Winner was at 20% or less']),
    es: skill['expert-strong'], sc: skill['strong-casual'], ec: skill['expert-casual'],
  };
}

function urReference() {
  const file = path.join(DIR, 'ur-reference.json');
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const { summary } = analyse(loadGames(resultsFile('ur', 'strong-vs-strong')));
  const gaps = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'results', 'ur', 'skill-gap.json'), 'utf8'));
  const skill = Object.fromEntries(gaps.map(g => [`${g.better}-${g.worse}`, +(100 * g.score).toFixed(1)]));
  const ref = { summary, skill, measures: measuresOf(summary, skill) };
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(ref, null, 2) + '\n');
  return ref;
}

const DRAMA = [['behind10', 10], ['open90', 10], ['lateShare', 10], ['lost90', 3], ['comeback20', 5]];
const UR_LOOKAHEAD = 79, UR_TURNS = 165;
const distance = (m, ur, keys) => keys.reduce((s, [k, scale]) => s + Math.abs(m[k] - ur[k]) / scale, 0) / keys.length;

function table() {
  const ur = urReference();
  const rows = fs.readdirSync(DIR).filter(f => f.endsWith('.json') && f !== 'ur-reference.json')
    .map(f => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')))
    .filter(v => v.drama)
    .map(v => {
      const m = measuresOf(v.drama, v.skill ?? {});
      const skill = v.lookahead ? Math.abs(v.lookahead.score - UR_LOOKAHEAD) / 5 : NaN;
      const length = Math.abs(Math.log(v.strongTurns / UR_TURNS)) / Math.log(1.25);
      return { v, m, drama: distance(m, ur.measures, DRAMA), skill, length };
    })
    .sort((a, b) => (a.drama + (a.skill || 3) + a.length) - (b.drama + (b.skill || 3) + b.length));
  const f = x => x === undefined || Number.isNaN(x) ? '–' : (+x).toFixed(0);
  const d = x => Number.isNaN(x) ? '–' : x.toFixed(2);
  const head = '| Variant | Rules | Drama dist. | Skill dist. | Length dist. | Behind in last 10% | Open at 90% | Late share | Lost after 90% | Winner ≤20% | Look-ahead vs rule of thumb | Turns | Stalls | 1st player | Steals |\n' +
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|';
  const u = ur.measures;
  const urRow = `| **Ur (Advanced)** | – | 0 | 0 | 0 | ${f(u.behind10)}% | ${f(u.open90)}% | ${f(u.lateShare)}% | ${u.lost90.toFixed(1)}% | ${f(u.comeback20)}% | ${UR_LOOKAHEAD}% (Perfect vs Hold the middle) | ${UR_TURNS} | 0% | – | – |`;
  const lines = rows.map(({ v, m, drama, skill, length }) =>
    `| ${v.label} (\`${v.name}\`) | ${v.rules} | ${d(drama)} | ${d(skill)} | ${d(length)} | ${f(m.behind10)}% | ${f(m.open90)}% | ${f(m.lateShare)}% | ${m.lost90.toFixed(1)}% | ${f(m.comeback20)}% | ${v.lookahead ? `${v.lookahead.score}% ±${v.lookahead.margin}` : '–'} | ${v.strongTurns} | ${v.strongStalls}% | ${v.greedy.firstWins}% | ${v.strongSteals} |`);
  return [head, urRow, ...lines].join('\n');
}

if (require.main === module) {
  const md = table();
  fs.writeFileSync(path.join(DIR, 'summary.md'), md + '\n');
  console.log(md);
}

module.exports = { table };
