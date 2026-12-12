// The Rum-Runner win-chance model: the chance that the player about to move wins, from both hands' readiness
// (readiness.js), fitted by logistic regression to how games actually ended.

const { readiness, CAP } = require('./readiness.js');

const oneHot = (x, n) => Array.from({ length: n }, (_, i) => +(Math.min(x, n - 1) === i));

// From the point of view of the player about to move (`next`)
function features(state, cfg, next) {
  const a = readiness(state, cfg, next), b = readiness(state, cfg, 1 - next);
  const side = r => [...oneHot(r.out, 5).slice(1), r.target / 7, r.melds / 4, r.ready / 2, r.near / 3,
    Math.min(r.outs, 12) / 12];
  return [1, ...side(a), ...side(b), a.draws / 4, b.draws / 4];
}

const sigmoid = z => 1 / (1 + Math.exp(-z));
const predict = (w, f) => sigmoid(w.reduce((sum, wi, i) => sum + wi * f[i], 0));

// rows: [{ f, y }] with y = 1 if the player about to move won
function fit(rows, steps = 300) {
  const n = rows[0].f.length, w = new Array(n).fill(0), m = w.map(() => 0), v = w.map(() => 0);
  for (let step = 1; step <= steps; step++) {
    const grad = w.map(() => 0);
    for (const { f, y } of rows) {
      const err = y - predict(w, f);
      for (let i = 0; i < n; i++) grad[i] += err * f[i];
    }
    for (let i = 0; i < n; i++) {
      const g = grad[i] / rows.length;
      m[i] = 0.9 * m[i] + 0.1 * g; v[i] = 0.999 * v[i] + 0.001 * g * g;
      w[i] += 0.05 * (m[i] / (1 - 0.9 ** step)) / (Math.sqrt(v[i] / (1 - 0.999 ** step)) + 1e-8);
    }
  }
  return w;
}

module.exports = { features, predict, fit, CAP };
