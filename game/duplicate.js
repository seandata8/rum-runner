// Duplicate matches: every deal is played twice, with the players swapping seats, so the luck of the cards mostly
// cancels out (as in duplicate bridge) and a difference between two players shows up in far fewer games.
//
// Run with: node game/duplicate.js <A> <B> [pairs] [rule changes as JSON] [first deal number]
//   players: greedy | smart | smart:<weights JSON> | lookahead:<play-outs> | learned:<model file>
//   e.g.  node game/duplicate.js 'smart:{"takeAt":99}' smart 3000
// Rules default to the game being played now (the 'fun' variant). Prints A's score against B, its margin of error,
// and the margin the same number of ordinary (non-duplicate) games would have had.
//
// Each seat draws from its own half of the stock (state.stocks in rules.js), so whoever sits in a seat gets the same
// cards from the stock, however many they draw and whenever. For each player every draw is still a random card they
// haven't seen, so the game is the same; only the luck is shared. The discard pile is shared as usual, and once one
// half runs out the seats draw from the other, and then from the reshuffled discard pile.
// Shared luck makes the two games of a pair alike, so their scores mostly cancel; the margin printed is measured from
// how much the pairs' scores actually vary.

const os = require('os');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const R = require('./rules.js');
const { smart } = require('./smart.js');
const { view, lookahead, greedyPlayer } = require('./ai.js');
const { VARIANTS } = require('./variants.js');

const seeded = seed => () => {  // mulberry32
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const models = {};
function makePlayer(spec, cfg) {
  if (spec === 'greedy') return greedyPlayer(cfg);
  if (spec === 'smart') return smart(cfg);
  if (spec.startsWith('smart:')) return smart(cfg, JSON.parse(spec.slice(6)));
  if (spec.startsWith('lookahead:')) return lookahead(cfg, Number(spec.split(':')[1]));
  if (spec.startsWith('learned:')) {  // learned:<model JSON file>
    const { learned } = require('./learned.js');
    const file = spec.slice(8);
    models[file] ??= JSON.parse(require('fs').readFileSync(file, 'utf8')).model;
    return learned(cfg, models[file]);
  }
  if (spec === 'grandmaster' || spec.startsWith('grandmaster:')) {  // grandmaster[:{"n":100,"top":4,"z":1,"model":file}]
    const { grandmaster } = require('./grandmaster.js');
    const o = spec.length > 12 ? JSON.parse(spec.slice(12)) : {};
    const file = o.model ?? require('path').join(__dirname, 'results', 'learned-fun.json');
    models[file] ??= JSON.parse(require('fs').readFileSync(file, 'utf8')).model;
    return grandmaster(cfg, models[file], o);
  }
  if (spec === 'drawer' || spec.startsWith('drawer:')) {  // drawer[:{"pass":true,"k":12,"model":file}] (passing.js)
    const { drawer } = require('./passing.js');
    const o = spec.length > 7 ? JSON.parse(spec.slice(7)) : {};
    const file = o.model ?? require('path').join(__dirname, 'results', 'learned-fun.json');
    models[file] ??= JSON.parse(require('fs').readFileSync(file, 'utf8')).model;
    return drawer(cfg, models[file], o);
  }
  throw new Error(`unknown player ${spec}`);
}

// One game on the deal from `seed`, players[0] moving first; returns the winner's seat (-1 if unfinished) and length
function playDeal(cfg, specs, seed) {
  const random = seeded(seed), players = specs.map(s => makePlayer(s, cfg));
  const state = R.newGame(cfg, random);
  // each seat draws from its own half of the stock, so the same seat gets the same cards whoever sits there
  state.stocks = [state.stock.filter((_, i) => i % 2 === 0), state.stock.filter((_, i) => i % 2 === 1)];
  while (state.winner === null) {
    const me = state.turn, p = players[me];
    R.takeTurn(state, cfg, (s, h, n) => p.source(view(s, me), h, n), (s, h, t, np) => p.decide(view(s, me), cfg, h, t, np),
      random, (s, h, c, n) => p.keep(view(s, me), h, c, n));
  }
  return { winner: state.winner, turns: state.turns, passes: players.reduce((n, p) => n + (p.passes ?? 0), 0) };
}

// A's score on one deal played both ways round (0, 0.5 or 1; an unfinished game counts as half)
function playPair(cfg, a, b, seed) {
  const score = (g, seatOfA) => g.winner === -1 ? 0.5 : g.winner === seatOfA ? 1 : 0;
  const g1 = playDeal(cfg, [a, b], seed), g2 = playDeal(cfg, [b, a], seed);
  return { score: (score(g1, 0) + score(g2, 1)) / 2, turns: (g1.turns + g2.turns) / 2, passes: (g1.passes + g2.passes) / 2,
    unfinished: ((g1.winner === -1) + (g2.winner === -1)) / 2 };
}

if (!isMainThread) {
  const { cfg, a, b, seeds } = workerData;
  for (const seed of seeds) parentPort.postMessage(playPair(cfg, a, b, seed));
  return;
}

// Plays `pairs` duplicate pairs on all cores. Resolves to A's score, its 95% margin, the margin of as many ordinary
// games, and the average length.
function match(cfg, a, b, pairs, { firstSeed = 1 } = {}) {
  const cores = os.cpus().length, results = [];
  const seeds = Array.from({ length: pairs }, (_, i) => firstSeed + i);
  return Promise.all(Array.from({ length: cores }, (_, core) => new Promise((done, fail) => {
    const worker = new Worker(__filename, { workerData: { cfg, a, b, seeds: seeds.filter((_, i) => i % cores === core) } });
    worker.on('message', r => results.push(r));
    worker.on('error', fail);
    worker.on('exit', done);
  }))).then(() => {
    const n = results.length, mean = results.reduce((s, r) => s + r.score, 0) / n;
    const variance = results.reduce((s, r) => s + (r.score - mean) ** 2, 0) / (n - 1);
    return {
      score: mean, margin: 1.96 * Math.sqrt(variance / n),
      ordinaryMargin: 1.96 * Math.sqrt(mean * (1 - mean) / (2 * n)),
      turns: results.reduce((s, r) => s + r.turns, 0) / n, pairs: n,
      passes: results.reduce((s, r) => s + r.passes, 0) / n,           // passes a game (both players)
      unfinished: results.reduce((s, r) => s + r.unfinished, 0) / n,   // share of games that hit maxTurns
    };
  });
}

module.exports = { match, playPair, playDeal, makePlayer, seeded };

if (require.main === module) {
  const [a, b, pairs = '2000', changes = '{}', firstSeed = '1'] = process.argv.slice(2);
  const fun = VARIANTS.find(v => v.name === 'fun').changes;
  const cfg = { ...R.BASE, ...fun, maxTurns: 600, ...JSON.parse(changes) };
  match(cfg, a, b, Number(pairs), { firstSeed: Number(firstSeed) }).then(r => console.log(`${a} vs ${b}: ${(100 * r.score).toFixed(1)}% ±${(100 * r.margin).toFixed(1)} ` +
    `(ordinary games: ±${(100 * r.ordinaryMargin).toFixed(1)}), ${r.pairs} deals played both ways, ${r.turns.toFixed(0)} turns`));
}
