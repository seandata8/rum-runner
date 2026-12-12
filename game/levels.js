// Casual, Advanced and Expert Rum-Runner players against each other, compared with Ur.
// Run with: node game/levels.js [variant] [--no-expert]   (default: the current rules, 'current' in variants.js)
//
// Levels (all decide only from what a player can see; see ai.js):
//   Casual    the design notes' rule of thumb (greedy.js)
//   Advanced  the smarter rule of thumb (smart.js)
//   Expert    the learned player (learned.js), trained on these rules by train-learned.js (learned-<variant>.json)
//
// Drama: games between equal players (Casual-Casual, Advanced-Advanced, Expert-Expert). The win-chance model
// (model.js, a spectator's view of both hands) is fitted on half of each set and gives the chances for the other half,
// which lib/measures.js measures as in the report. Ur's games between its equal levels are measured the same way.
// Skill: how often the better player wins, in each pairing.
// Writes game/results/levels-<variant>.json and .md, and the measured games to results/rum-runner/.

const os = require('os');
const fs = require('fs');
const path = require('path');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const { BASE } = require('./rules.js');
const { playGame } = require('./game.js');

if (!isMainThread) {
  const { cfg, jobs } = workerData;
  for (const players of jobs) parentPort.postMessage(playGame(cfg, players));
  return;
}

const { fit, predict } = require('./model.js');
const { analyse } = require('./lib/measures.js');
const { saveGames, loadGames, resultsFile } = require('./lib/results.js');
const { VARIANTS } = require('./variants.js');

let LEVELS = { casual: 'greedy', advanced: 'smart', expert: null };  // expert: set for the variant below
const NAMES = { casual: 'Casual', advanced: 'Advanced', expert: 'Expert' };
const SAME = { casual: 6000, advanced: 6000, expert: 6000 };      // games between equal players
const CROSS = [['advanced', 'casual', 3000], ['expert', 'advanced', 3000], ['expert', 'casual', 3000]];

function play(cfg, count, players, onProgress) {
  const cores = os.cpus().length, games = [];
  const all = Array.from({ length: count }, (_, i) => i % 2 ? [players[1], players[0]] : players);
  return Promise.all(Array.from({ length: cores }, (_, core) => new Promise((done, fail) => {
    const worker = new Worker(__filename, { workerData: { cfg, jobs: all.filter((_, i) => i % cores === core) } });
    worker.on('message', g => { games.push(g); if (onProgress && games.length % 100 === 0) onProgress(games.length); });
    worker.on('error', fail);
    worker.on('exit', done);
  }))).then(() => games);
}

const rowsOf = games => {
  const rows = [];
  for (const g of games) if (!g.stalled) g.rows.forEach((f, i) => rows.push({ f, y: +((g.result === 1) === (g.movers[i] === 0)) }));
  return rows;
};
const mean = xs => xs.reduce((a, b) => a + b, 0) / xs.length;

// Chances for half the games from a model fitted on the other half; measured like every game in the report
function drama(games, saveAs) {
  const half = i => Math.floor(i / 2) % 2;
  const weights = fit(rowsOf(games.filter((_, i) => half(i) === 0)), 500);
  const bins = Array.from({ length: 10 }, () => [0, 0, 0]);
  const measured = games.filter((g, i) => half(i) === 1 && !g.stalled).map(g => {
    const scores = g.rows.map((f, i) => { const p = predict(weights, f); return g.movers[i] === 0 ? p : 1 - p; });
    scores.forEach(p => { const b = bins[Math.min(9, Math.floor(p * 10))]; b[0]++; b[1] += p; b[2] += g.result; });
    scores.push(g.result);
    return { sides: ['first', 'second'], players: g.players, result: g.result, scores: scores.map(p => +p.toFixed(4)) };
  });
  if (fs.existsSync(resultsFile('rum-runner', saveAs))) fs.unlinkSync(resultsFile('rum-runner', saveAs));
  saveGames('rum-runner', saveAs, measured);
  const calibration = Math.max(...bins.filter(b => b[0] > 200).map(([n, p, a]) => Math.abs(p - a) / n * 100));
  return { ...analyse(measured), calibration: +calibration.toFixed(1), measured: measured.length };
}

(async () => {
  const name = process.argv[2] ?? 'current';
  const noExpert = process.argv.includes('--no-expert');  // Casual and Advanced only (Expert takes hours)
  const variant = VARIANTS.find(v => v.name === name);
  if (!variant) throw new Error(`no variant ${name}`);
  const cfg = { ...BASE, ...variant.changes };
  LEVELS.expert = `learned:${path.join(__dirname, 'results', `learned-${name}.json`)}`;
  const t0 = Date.now();
  const log = (...a) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s]`, ...a);
  const out = { variant: name, label: variant.label, changes: variant.changes, expert: 'learned', same: {}, skill: {} };

  for (const [level, count] of Object.entries(SAME)) {
    if (noExpert && level === 'expert') continue;
    const p = LEVELS[level];
    const games = await play(cfg, count, [p, p], n => n % 600 === 0 && log(`${level}: ${n}/${count}`));
    const d = drama(games, `${name}-${level}-vs-${level}`);
    out.same[level] = {
      games: count, turns: +mean(games.map(g => g.turns)).toFixed(1), steals: +mean(games.map(g => g.steals)).toFixed(2),
      melds: +mean(games.map(g => g.melds)).toFixed(2), stalls: +(100 * mean(games.map(g => +g.stalled))).toFixed(1),
      firstWins: +(100 * mean(games.filter(g => !g.stalled).map(g => g.result))).toFixed(1),
      calibration: d.calibration, measured: d.measured, drama: d.summary, excitement: d.excitement, lateExcitement: d.lateExcitement,
    };
    log(level, out.same[level]);
    fs.writeFileSync(path.join(__dirname, 'results', `levels-${name}.json`), JSON.stringify(out, null, 2) + '\n');
  }
  for (const [better, worse, count] of CROSS) {
    if (noExpert && better === 'expert') continue;
    const games = await play(cfg, count, [LEVELS[better], LEVELS[worse]], n => n % 600 === 0 && log(`${better}-${worse}: ${n}/${count}`));
    const score = mean(games.map(g => g.players[0] === LEVELS[better] ? g.result : 1 - g.result));
    out.skill[`${better}-${worse}`] = { games: count, score: +(100 * score).toFixed(1),
      margin: +(196 * Math.sqrt(score * (1 - score) / count)).toFixed(1), turns: +mean(games.map(g => g.turns)).toFixed(1) };
    log(better, 'vs', worse, out.skill[`${better}-${worse}`]);
    fs.writeFileSync(path.join(__dirname, 'results', `levels-${name}.json`), JSON.stringify(out, null, 2) + '\n');
  }
  log('done');
})();
