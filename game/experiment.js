// Measures Rum-Runner variants against Ur, the same way the report measures every game.
// Run with: node game/experiment.js <variant> [variant ...]   (variants are in variants.js; 'all' runs all)
//
// For each variant:
// 1. 3,000 games between greedy players (players.js): stall rate, length, first-player advantage, a first model.
// 2. The win-chance model is improved over a few rounds of games between rated players who make varied choices, so
//    it learns what each feature is worth rather than what happens to go with winning in greedy games.
// 3. Expert, Advanced and Casual are tuned to give up 8, 18 and 40 points of winning chance a game (lib/skill.js).
// 4. 6,000 Advanced-vs-Advanced games: a chance model is fitted to half and gives the chances for the other half, which
//    lib/measures.js measures (excitement, comebacks, how open the end is), as in the report.
// 5. Expert, Advanced and Casual play each other, to measure how much skill matters (only with --levels: these players
//    are weak, so lookahead.js measures the room for skill instead).
// The summary goes to game/results/<variant>.json; the measured games to results/rum-runner/.

const os = require('os');
const fs = require('fs');
const path = require('path');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const { BASE } = require('./rules.js');
const { playGame } = require('./game.js');
const { fit, predict } = require('./model.js');

if (!isMainThread) {
  const { cfg, jobs } = workerData;
  for (const { players, options, keepRows } of jobs) {
    const g = playGame(cfg, players, options);
    if (!keepRows) { delete g.rows; delete g.movers; }
    parentPort.postMessage(g);
  }
  return;
}

const { LEVELS, tune } = require('./lib/skill.js');
const { analyse } = require('./lib/measures.js');
const { saveGames, loadGames, resultsFile } = require('./lib/results.js');
const { VARIANTS } = require('./variants.js');

// Plays games on every core. `make(i)` gives game i's { players, options, keepRows }.
function play(cfg, count, make) {
  const cores = os.cpus().length, games = [];
  const all = Array.from({ length: count }, (_, i) => make(i));
  return Promise.all(Array.from({ length: cores }, (_, core) => new Promise((done, fail) => {
    const jobs = all.filter((_, i) => i % cores === core);
    const worker = new Worker(__filename, { workerData: { cfg, jobs } });
    worker.on('message', g => games.push(g));
    worker.on('error', fail);
    worker.on('exit', done);
  }))).then(() => games);
}

const rowsOf = (games, share = 1) => {
  const rows = [];
  for (const g of games) if (!g.stalled) g.rows.forEach((f, i) => {
    if (share >= 1 || Math.random() < share) rows.push({ f, y: +((g.result === 1) === (g.movers[i] === 0)) });
  });
  return rows;
};
const mean = xs => xs.reduce((a, b) => a + b, 0) / xs.length;
const pct = x => +(100 * x).toFixed(1);

async function run(variant) {
  const cfg = { ...BASE, ...variant.changes };
  const t0 = Date.now();
  const log = (...a) => console.log(`[${variant.name} ${Math.round((Date.now() - t0) / 1000)}s]`, ...a);

  // 1. Greedy games
  const greedy = await play(cfg, 3000, i => ({ players: ['greedy', 'greedy'], options: {}, keepRows: true }));
  const greedyStats = {
    stalls: pct(mean(greedy.map(g => +g.stalled))), turns: Math.round(mean(greedy.map(g => g.turns))),
    firstWins: pct(mean(greedy.filter(g => !g.stalled).map(g => g.result))),
    steals: +mean(greedy.map(g => g.steals)).toFixed(2),
  };
  log('greedy', greedyStats);

  // 2. The model, improved on varied play
  let pool = rowsOf(greedy, 0.5), weights = fit(pool, 400);
  for (let round = 0; round < 3; round++) {
    const games = await play(cfg, 1200, i => ({
      players: [i % 2 ? 'soft:2' : 'soft:0.7', i % 3 ? 'soft:0.7' : 'greedy'], options: { weights }, keepRows: true }));
    pool = [...pool.slice(-120000), ...rowsOf(games, 0.5)];
    weights = fit(pool, 400);
  }
  const vsGreedy = await play(cfg, 1000, i => ({ players: i % 2 ? ['best', 'greedy'] : ['greedy', 'best'], options: { weights } }));
  const bestVsGreedy = pct(mean(vsGreedy.map((g, i) => g.players[0] === 'best' ? g.result : 1 - g.result)));
  log('best vs greedy', bestVsGreedy);

  // 3. Skill levels (just Advanced, for the drama, unless --levels)
  const temperatures = {};
  for (const [level, target] of Object.entries(LEVELS).filter(([l]) => WITH_LEVELS || l === 'strong')) {
    const found = await tune(target, async temperature => {
      const p = `soft:${temperature}`;
      const games = await play(cfg, 400, () => ({ players: [p, p], options: { weights } }));
      return mean(games.map(g => (g.lost[0] + g.lost[1]) / 2));
    }, { low: 0.05, high: 30, steps: 8 });
    temperatures[level] = found.temperature;
    log(level, found);
  }

  // 4. Advanced vs Advanced, with chances fitted on one half and measured on the other
  const strong = await play(cfg, 6000, () => ({ players: ['strong', 'strong'], options: { weights, temperatures }, keepRows: true }));
  const half = i => Math.floor(i / 2) % 2;
  const chanceWeights = fit(rowsOf(strong.filter((_, i) => half(i) === 0)), 500);
  const bins = Array.from({ length: 10 }, () => [0, 0, 0]);
  const measured = strong.filter((g, i) => half(i) === 1).map(g => {
    const scores = [...g.rows.map((f, i) => { const p = predict(chanceWeights, f); return g.movers[i] === 0 ? p : 1 - p; })];
    if (!g.stalled) scores.forEach(p => { const b = bins[Math.min(9, Math.floor(p * 10))]; b[0]++; b[1] += p; b[2] += g.result; });
    scores.push(g.result);
    return { sides: ['first', 'second'], players: g.players, result: g.result, scores: scores.map(p => +p.toFixed(4)) };
  });
  const calibration = Math.max(...bins.filter(b => b[0] > 200).map(([n, p, a]) => Math.abs(p - a) / n * 100));
  const name = `${variant.name}-strong`;
  if (fs.existsSync(resultsFile('rum-runner', name))) fs.unlinkSync(resultsFile('rum-runner', name));
  saveGames('rum-runner', name, measured);
  const drama = analyse(measured);
  log('drama', drama.summary, 'calibration off by up to', calibration.toFixed(1));

  // 5. Skill
  const skill = {};
  for (const [better, worse] of WITH_LEVELS ? [['expert', 'strong'], ['strong', 'casual'], ['expert', 'casual']] : []) {
    const games = await play(cfg, 3000, i => ({ players: i % 2 ? [better, worse] : [worse, better], options: { weights, temperatures } }));
    skill[`${better}-${worse}`] = pct(mean(games.map(g => g.players[0] === better ? g.result : 1 - g.result)));
  }
  log('skill', skill);

  const previous = path.join(__dirname, 'results', `${variant.name}.json`);
  const kept = fs.existsSync(previous) ? JSON.parse(fs.readFileSync(previous, 'utf8')) : {};
  const summary = {
    ...(kept.lookahead && { lookahead: kept.lookahead }),
    ...(!WITH_LEVELS && kept.skill && { skill: kept.skill }),
    name: variant.name, label: variant.label, rules: variant.rules, changes: variant.changes, greedy: greedyStats,
    bestVsGreedy, temperatures, strongStalls: pct(mean(strong.map(g => +g.stalled))),
    strongTurns: Math.round(mean(strong.map(g => g.turns))), strongSteals: +mean(strong.map(g => g.steals)).toFixed(2),
    calibration: +calibration.toFixed(1), drama: drama.summary, excitement: drama.excitement,
    lateExcitement: drama.lateExcitement, ...((WITH_LEVELS || !kept.skill) && { skill }), seconds: Math.round((Date.now() - t0) / 1000),
  };
  fs.mkdirSync(path.join(__dirname, 'results'), { recursive: true });
  fs.writeFileSync(path.join(__dirname, 'results', `${variant.name}.json`), JSON.stringify(summary, null, 2) + '\n');
  return summary;
}

const WITH_LEVELS = process.argv.includes('--levels');

(async () => {
  const names = process.argv.slice(2).filter(a => !a.startsWith('--'));
  const chosen = names.includes('all') ? VARIANTS : names.map(n => VARIANTS.find(v => v.name === n) ?? (() => { throw new Error(`no variant ${n}`); })());
  for (const v of chosen) await run(v);
})();
