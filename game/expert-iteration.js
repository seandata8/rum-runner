// Expert iteration (the AlphaZero idea, in a light form): look-ahead finds better choices than the learned player's
// first impressions, so train the learned player to predict what the look-ahead finds, and repeat with the better
// player doing the look-ahead.
//
// Each round, starting from the champion (at first the Expert, results/learned-fun.json):
//  1. Positions: games between champions (with a small chance of a random choice, for variety); at a few random
//     decisions in each (a play or discard with at least 2 different options, none of which goes out), the options to
//     rate are the champion's `top` favourites and `extra` others at random.
//  2. Each option is played out `n` times to the end of the game, the champion on both sides, the unseen cards dealt at
//     random from what the player hasn't seen (ai.js view()), the same deals for every option. The share of play-outs
//     won is that option's target: the chance of winning after it (noisy for one position; the noise averages out).
//     The same games also give ordinary rows (a choice made and whether that player went on to win), as
//     train-learned.js uses, so the model keeps its footing on choices the look-ahead doesn't rate.
//  3. The champion's model is trained further on this round's rows and the last round's.
//  4. Duplicate matches: the new model against the champion, and against the Expert. If it beats the champion it becomes
//     the champion.
// Checked on held-out positions before and after training: how often the model's favourite among the rated options is
// the one the play-outs rate best, and how much chance its favourite gives up against that one.
//
// Run with: node game/expert-iteration.js [rounds] [positions per round] [play-outs] [top] [extra]
//   → results/learned-ei-<round>.json (each round's model), results/learned-ei.json (the champion),
//     results/expert-iteration.log, results/ei-data-<round>.json (the rated positions; not kept in git)
// The rules: the ones being played now, with No hoarding on (as on the play page).

const os = require('os');
const fs = require('fs');
const path = require('path');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const R = require('./rules.js');
const { VARIANTS } = require('./variants.js');
const { learned, choiceFeatures, predict } = require('./learned.js');
const { view } = require('./ai.js');

const cfg = { ...R.BASE, ...VARIANTS.find(v => v.name === 'fun').changes, meldOnReshuffle: true, maxTurns: 600 };
const dir = path.join(__dirname, 'results');
const seeded = seed => () => {  // mulberry32
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const signature = (o, state) => [o.play?.kind ?? '-', (o.play?.cards ?? []).map(R.key).sort((a, b) => a - b).join(','),
  o.play?.from ? state.sides.findIndex(side => side.includes(o.play.from)) + ':' + o.play.from.cards.map(R.key).sort((a, b) => a - b).join(',') : '',
  o.discard === null || o.discard === undefined ? '-' : R.key(o.discard)].join('|');
const goesOut = (o, hand, state) => hand.length - (o.play ? o.play.cards.length : 0) - (o.discard === null ? 0 : 1) === 0
  && R.canGoOutWith(o.play, cfg, state.sides[state.turn].length);

// ---- Worker: rate positions ----
if (!isMainThread) {
  const { model, positions, n, top, extra, seed0, perGame } = workerData;
  const player = learned(cfg, model);
  const turn = (s, random, decide) => R.takeTurn(s, cfg, (st, h, m) => player.source(st, h, m), decide, random,
    (st, h, c, m) => player.keep(st, h, c, m));
  // (EI_TRUE=1, a test: the play-outs keep the opponents' real hands, and only the stock is shuffled; it cheats)
  const playOuts = (state, hand, option, from, real) => {
    const me = state.turn, out = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      const random = seeded(from + k), s = view(state, me, random);
      if (process.env.EI_TRUE) {
        for (let p = 0; p < s.hands.length; p++) if (p !== me) s.hands[p] = real.hands[p].slice();
        s.stock = R.shuffle(real.stock.slice(), random);
      }
      s.hands[me] = hand.slice();
      let first = true;
      const decide = (st, h, t, np) => {
        if (first && !np) { first = false; return option; }
        return player.decide(st, cfg, h, t, np);
      };
      turn(s, random, decide);
      while (s.winner === null) turn(s, random, (st, h, t, np) => player.decide(st, cfg, h, t, np));
      out[k] = s.winner === me ? 1 : s.winner < 0 ? 0.5 : 0;
    }
    return out;
  };
  let done = 0, seed = seed0;
  while (done < positions) {
    const s = R.newGame(cfg), plays = [];  // plays: features of each choice made, for the ordinary rows
    const stops = new Set(Array.from({ length: perGame }, () => Math.floor(Math.random() * 50)));
    let decisions = 0;
    const rated = [];
    while (s.winner === null) {
      const me = s.turn;
      turn(s, Math.random, (st, h, t, np) => {
        // the learned player's choice (as learned.js makes it), with a 5% chance of a random one
        const seen = view(st, me), options = R.finishes(seen, cfg, h, t, np);
        if (!options.length) return { play: null, discard: null };
        const out = options.findIndex(o => goesOut(o, h, seen));
        if (out >= 0) return options[out];
        const xs = choiceFeatures(seen, cfg, h, options), vs = xs.map(x => predict(model, x));
        const i = Math.random() < 0.05 ? Math.floor(Math.random() * options.length) : vs.indexOf(Math.max(...vs));
        const choice = options[i];
        if (Math.random() < 0.35) plays.push({ x: xs[i], seat: me });
        if (np) return choice;
        if (stops.has(decisions++) && done + rated.length < positions) {  // (none goes out: that was taken above)
          // the options to rate: the favourites, and a few others
          const all = options.map((o, j) => ({ o, x: xs[j], v: vs[j] })).sort((a, b) => b.v - a.v);
          const keys = new Set(), unique = all.filter(c => { const k = signature(c.o, seen); if (keys.has(k)) return false; keys.add(k); return true; });
          if (unique.length >= 2) {
            const rest = unique.slice(top);
            for (let j = rest.length - 1; j > 0; j--) { const r = Math.floor(Math.random() * (j + 1)); [rest[j], rest[r]] = [rest[r], rest[j]]; }
            const list = [...unique.slice(0, top), ...rest.slice(0, extra)];
            seed += n;
            for (const c of list) c.y = playOuts(seen, h, c.o, seed, st).reduce((a, b) => a + b, 0) / n;
            rated.push(list.map(c => ({ x: c.x, y: c.y, v: c.v })));
          }
        }
        return choice;
      });
    }
    const ordinary = s.winner < 0 ? [] : plays.map(p => ({ x: p.x, y: +(s.winner === p.seat) }));
    done += rated.length;
    parentPort.postMessage({ rated, ordinary });
  }
  return;
}

// ---- Main ----
const [rounds, positions, n, top, extra] = [3, 12000, 250, 4, 2].map((d, i) => Number(process.argv[2 + i] ?? d));
const logFile = path.join(dir, 'expert-iteration.log'), t0 = Date.now();
const log = (...a) => { const line = `[${((Date.now() - t0) / 60000).toFixed(0)} min] ${a.join(' ')}`; console.log(line); fs.appendFileSync(logFile, line + '\n'); };
const pct = x => (100 * x).toFixed(1);

function rate(model, count, seedBase) {
  const cores = os.cpus().length, rated = [], ordinary = [];
  let last = Date.now();
  return Promise.all(Array.from({ length: cores }, (_, i) => new Promise((done, fail) => {
    const w = new Worker(__filename, { workerData: { model, positions: Math.floor(count / cores) + (i < count % cores ? 1 : 0),
      n, top, extra, seed0: seedBase + i * 1e8, perGame: 3 } });
    w.on('message', m => {
      rated.push(...m.rated); ordinary.push(...m.ordinary);
      if (Date.now() - last > 15 * 60000) { last = Date.now(); log(`  rated ${rated.length}/${count} positions`); }
    });
    w.on('error', fail); w.on('exit', done);
  }))).then(() => ({ rated, ordinary }));
}

// On held-out positions: how often the model's favourite (of the rated options) is the play-outs' best, and the chance
// its favourite gives up against that best (as the play-outs measure it, so a little flattering to the play-outs)
function score(model, positions) {
  let agree = 0, regret = 0;
  for (const list of positions) {
    const fav = list.reduce((a, b) => predict(model, b.x) > predict(model, a.x) ? b : a);
    const best = list.reduce((a, b) => b.y > a.y ? b : a);
    agree += fav === best; regret += best.y - fav.y;
  }
  return { agree: agree / positions.length, regret: regret / positions.length };
}
const check = (model, positions) => (s => `favourite is the play-outs' best ${pct(s.agree)}%, gives up ${pct(s.regret)} points`)(score(model, positions));
// Training on the ratings: what matters for choosing is how the options of one position compare, not how good the
// position is, so the rated options of each position are trained as a group (the listwise loss AlphaZero uses for its
// moves): the model's preferences, softmax(chance / tau) over the group, are pulled towards the play-outs',
// softmax(rated chance / tau). tau = 0.02: an option 2 points better is preferred e (2.7) times as much. The ordinary rows
// (a choice, and whether that player won) keep their usual log loss, so the model still knows who is ahead. `rank`
// weighs the groups against them.
function trainRank(model, groups, ordinary, { rate, epochs, rank, tau = 0.02, batch = 256, random = Math.random }) {
  const m = JSON.parse(JSON.stringify(model)), H = m.W2.length, n = m.W1[0].length;
  const moments = [...m.W1, m.b1, m.W2].map(p => [p.map(() => 0), p.map(() => 0)]);
  let b2m = 0, b2v = 0, step = 0;
  // the items: an ordinary row, or a group; a batch holds about `batch` rows' worth
  const items = [...ordinary.map(r => ({ row: r })), ...groups.map(g => ({ group: g }))];
  const forward = x => {
    const h = new Array(H);
    let z = m.b2;
    for (let j = 0; j < H; j++) { let a = m.b1[j]; const w = m.W1[j]; for (let i = 0; i < n; i++) a += w[i] * x[i]; h[j] = Math.tanh(a); z += m.W2[j] * h[j]; }
    return { h, z };
  };
  for (let e = 0; e < epochs; e++) {
    for (let i = items.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [items[i], items[j]] = [items[j], items[i]]; }
    for (let s = 0; s < items.length;) {
      const gW1 = m.W1.map(r => r.map(() => 0)), gb1 = new Array(H).fill(0), gW2 = new Array(H).fill(0);
      let gb2 = 0, size = 0;
      const back = (x, h, dz) => {
        gb2 += dz;
        for (let j = 0; j < H; j++) { gW2[j] += dz * h[j]; const d = dz * m.W2[j] * (1 - h[j] * h[j]); gb1[j] += d; const g = gW1[j]; for (let i = 0; i < n; i++) g[i] += d * x[i]; }
      };
      while (s < items.length && size < batch) {
        const it = items[s++];
        if (it.row) { const { h, z } = forward(it.row.x); back(it.row.x, h, 1 / (1 + Math.exp(-z)) - it.row.y); size++; continue; }
        const f = it.group.map(o => forward(o.x)), c = f.map(({ z }) => 1 / (1 + Math.exp(-z)));
        const soft = v => { const mx = Math.max(...v), ex = v.map(a => Math.exp((a - mx) / tau)), t = ex.reduce((a, b) => a + b, 0); return ex.map(a => a / t); };
        const p = soft(c), q = soft(it.group.map(o => o.y));
        it.group.forEach((o, k) => back(o.x, f[k].h, rank * (p[k] - q[k]) / tau * c[k] * (1 - c[k])));
        size += it.group.length;
      }
      step++;
      const b1c = 1 - 0.9 ** step, b2c = 1 - 0.999 ** step;
      const update = (p, g, mo) => { for (let i = 0; i < p.length; i++) {
        const gi = g[i] / size; mo[0][i] = 0.9 * mo[0][i] + 0.1 * gi; mo[1][i] = 0.999 * mo[1][i] + 0.001 * gi * gi;
        p[i] -= rate * (mo[0][i] / b1c) / (Math.sqrt(mo[1][i] / b2c) + 1e-8);
      } };
      for (let j = 0; j < H; j++) update(m.W1[j], gW1[j], moments[j]);
      update(m.b1, gb1, moments[H]); update(m.W2, gW2, moments[H + 1]);
      const g2 = gb2 / size; b2m = 0.9 * b2m + 0.1 * g2; b2v = 0.999 * b2v + 0.001 * g2 * g2;
      m.b2 -= rate * (b2m / b1c) / (Math.sqrt(b2v / b2c) + 1e-8);
    }
  }
  return m;
}
const logLoss = (model, rows) => rows.reduce((s, { x, y }) => { const p = Math.min(1 - 1e-7, Math.max(1e-7, predict(model, x))); return s - y * Math.log(p) - (1 - y) * Math.log(1 - p); }, 0) / rows.length;

// Ways to train further from the champion, slow to fast; each round keeps the one whose favourites give up least on the
// held-out positions (training too hard on a round's rows can undo what the model knew)
const SETTINGS = JSON.parse(process.env.EI_SETTINGS ?? 'null') ?? [
  { rate: 0.00003, epochs: 3, rank: 1 }, { rate: 0.0001, epochs: 3, rank: 1 }, { rate: 0.0003, epochs: 3, rank: 1 },
  { rate: 0.0001, epochs: 3, rank: 1, ordinary: false }, { rate: 0.0003, epochs: 3, rank: 0 }, { rate: 0.001, epochs: 3, rank: 0.3 }];

(async () => {
  const { match } = require('./duplicate.js');
  const expertFile = path.join(dir, 'learned-fun.json');
  let champion = { file: expertFile, model: JSON.parse(fs.readFileSync(expertFile, 'utf8')).model, name: 'Expert' };
  const buffer = { groups: [], ordinary: [] };  // every round's rows (each round trains on all of them so far)
  log(`expert iteration: ${rounds} rounds, ${positions} positions a round, ${n} play-outs for each of ${top} favourites + ${extra} others; No hoarding on`);
  for (let round = 1; round <= rounds; round++) {
    try {
      log(`round ${round}: rating positions from games between champions (${champion.name})`);
      // (EI_DATA=<file>: reuse rated positions from an earlier run for the first round, to try out the training)
      const data = round === 1 && process.env.EI_DATA ? JSON.parse(fs.readFileSync(process.env.EI_DATA, 'utf8'))
        : await rate(champion.model, positions, round * 1e9);
      if (!(round === 1 && process.env.EI_DATA)) fs.writeFileSync(path.join(dir, `ei-data-${round}.json`), JSON.stringify(data));
      const held = data.rated.filter((_, i) => i % 20 === 0), fit = data.rated.filter((_, i) => i % 20 !== 0);
      log(`round ${round}: ${data.rated.length} positions rated, ${data.ordinary.length} ordinary rows; champion on held-out positions: ${check(champion.model, held)}`);
      buffer.groups.push(...fit.map(g => g.map(r => ({ x: r.x, y: r.y }))));
      buffer.ordinary.push(...data.ordinary.map(r => ({ x: r.x, y: r.y })));
      const { groups, ordinary } = buffer, test = held.flat();
      const before = logLoss(champion.model, test);
      let r = null;
      for (const setting of SETTINGS) {
        const t = { model: trainRank(champion.model, setting.rank ? groups : [], setting.ordinary === false ? [] : ordinary, setting) };
        t.loss = logLoss(t.model, test);
        // chosen by a match against the champion on deals of its own (the deals the result is reported on are others)
        const tryFile = path.join(dir, `learned-ei-${round}-try.json`);
        fs.writeFileSync(tryFile, JSON.stringify({ model: t.model }));
        t.trial = (await match(cfg, `learned:${tryFile}`, `learned:${champion.file}`, 4000, { firstSeed: 1e6 + round * 1e5 })).score;
        fs.unlinkSync(tryFile);
        log(`round ${round}: trained on ${groups.length} rated positions and ${ordinary.length} ordinary rows (${JSON.stringify(setting)}); held-out loss ${before.toFixed(4)} → ${t.loss.toFixed(4)}; ${check(t.model, held)}; trial against the champion ${pct(t.trial)}%`);
        if (!r || t.trial > r.trial) r = t;
      }
      const file = path.join(dir, `learned-ei-${round}.json`);
      fs.writeFileSync(file, JSON.stringify({ round, loss: r.loss, model: r.model }));
      const vsChampion = await match(cfg, `learned:${file}`, `learned:${champion.file}`, 4000);
      const vsExpert = champion.file === expertFile ? vsChampion : await match(cfg, `learned:${file}`, `learned:${expertFile}`, 4000);
      const vsAdvanced = await match(cfg, `learned:${file}`, 'smart', 2000);
      log(`round ${round}: new model against the champion (${champion.name}) ${pct(vsChampion.score)}% ±${pct(vsChampion.margin)}, against the Expert ${pct(vsExpert.score)}% ±${pct(vsExpert.margin)}, against Advanced ${pct(vsAdvanced.score)}% ±${pct(vsAdvanced.margin)}`);
      if (vsChampion.score > 0.5) {
        champion = { file, model: r.model, name: `round ${round}` };
        fs.copyFileSync(file, path.join(dir, 'learned-ei.json'));
        log(`round ${round}: the new model is the champion`);
      } else log(`round ${round}: the champion stays (${champion.name})`);
    } catch (e) {
      log(`round ${round} FAILED: ${e.stack}`);
      break;
    }
  }
  log(`done; champion: ${champion.name}`);
})();
