// Trains the learned player (learned.js): generation 0 learns from the Advanced player's games, each later
// generation from the previous generation's own games. Every choice is played with a small chance of a random one, so
// the model also sees positions good players avoid. After each generation, the new player plays the Advanced player in
// duplicate matches (duplicate.js).
// Run with: node game/train-learned.js [generations] [games per generation] [generation to continue from]
//   [rule changes as JSON] [name]   (defaults: the rules being played now, 'fun'; -1 to start afresh)
//   → game/results/learned-<name>-<generation>.json (and learned-<name>.json, the best so far)

const os = require('os');
const fs = require('fs');
const path = require('path');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const R = require('./rules.js');
const { smart } = require('./smart.js');
const { view } = require('./ai.js');
const { learned, choiceFeatures, train } = require('./learned.js');

const KEEP = 0.35;     // share of positions kept (neighbouring positions in a game are much alike)
const EXPLORE = 0.08;  // chance of a random choice

if (!isMainThread) {
  const { cfg, model, games } = workerData;
  const rows = [];
  for (let g = 0; g < games; g++) {
    const state = R.newGame(cfg), found = [];
    const players = state.hands.map((_, seat) => {
      const record = x => { if (Math.random() < KEEP) found.push({ x, seat }); };
      if (model) return learned(cfg, model, { explore: EXPLORE, record });
      // generation 0: the Advanced player, recording the position each of its choices leaves
      const base = smart(cfg);
      return { ...base, decide(s, c, hand, taken, noPlay) {
        const options = R.finishes(s, cfg, hand, taken, noPlay);
        const o = options.length && Math.random() < EXPLORE ? options[Math.floor(Math.random() * options.length)]
          : base.decide(s, c, hand, taken, noPlay);
        const i = options.indexOf(o);
        if (i >= 0) record(choiceFeatures(s, cfg, hand, options)[i]);
        return o;
      } };
    });
    while (state.winner === null) {
      const me = state.turn, p = players[me];
      R.takeTurn(state, cfg, (s, h, n) => p.source(view(s, me), h, n), (s, h, t, np) => p.decide(view(s, me), cfg, h, t, np),
        Math.random, (s, h, c, n) => p.keep(view(s, me), h, c, n));
    }
    if (state.winner < 0) continue;
    for (const { x, seat } of found) rows.push({ x, y: +(state.winner === seat) });
  }
  parentPort.postMessage(rows);
  return;
}

const play = (cfg, model, games) => {
  const cores = os.cpus().length;
  return Promise.all(Array.from({ length: cores }, (_, core) => new Promise((done, fail) => {
    const w = new Worker(__filename, { workerData: { cfg, model, games: Math.ceil(games / cores) } });
    let rows; w.on('message', r => { rows = r; }); w.on('error', fail); w.on('exit', () => done(rows));
  }))).then(parts => parts.flat());
};

(async () => {
  const generations = Number(process.argv[2] ?? 4), games = Number(process.argv[3] ?? 20000);
  const { VARIANTS } = require('./variants.js');
  const { match } = require('./duplicate.js');
  const name = process.argv[6] ?? 'fun';
  const cfg = { ...R.BASE, ...VARIANTS.find(v => v.name === 'fun').changes, maxTurns: 600, ...JSON.parse(process.argv[5] ?? '{}') };
  const dir = path.join(__dirname, 'results');
  const t0 = Date.now(), log = (...a) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s]`, ...a);
  const from = process.argv[4] === undefined ? -1 : Number(process.argv[4]);
  let model = from < 0 ? null : JSON.parse(fs.readFileSync(path.join(dir, `learned-${name}-${from}.json`), 'utf8')).model;
  let data = [], best = { score: 0 };
  for (let gen = from + 1; gen <= from + generations; gen++) {
    const rows = await play(cfg, model, games);
    log(`generation ${gen}: ${rows.length} positions from ${games} games`);
    data = [...data.slice(-Math.floor(rows.length / 2)), ...rows];  // the new games, and some of the last generation's
    const test = data.filter((_, i) => i % 20 === 0), fitOn = data.filter((_, i) => i % 20 !== 0);
    const r = train(fitOn, test, { model: model && JSON.parse(JSON.stringify(model)) });
    model = r.model;
    const file = path.join(dir, `learned-${name}-${gen}.json`);
    fs.writeFileSync(file, JSON.stringify({ generation: gen, loss: r.loss, model }));
    // with more players: one learned player against Advanced players, seats rotating (fair share 1 / players)
    const m = (cfg.players ?? 2) === 2 ? await match(cfg, `learned:${file}`, 'smart', 2000)
      : (s => ({ score: s.score / 100, margin: s.margin / 100, turns: NaN }))(require('./multi.js').share(cfg, [`learned:${file}`, ...Array(cfg.players - 1).fill('smart')], 3000));
    log(`generation ${gen}: test loss ${r.loss.toFixed(4)}, against Advanced ${(100 * m.score).toFixed(1)}% ±${(100 * m.margin).toFixed(1)}, ${m.turns.toFixed(0)} turns`);
    if (m.score > best.score) { best = { score: m.score, gen }; fs.copyFileSync(file, path.join(dir, `learned-${name}.json`)); }
  }
  log(`best: generation ${best.gen}, ${(100 * best.score).toFixed(1)}% against Advanced`);
})();
