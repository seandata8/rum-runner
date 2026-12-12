// How good are the Expert's draws? The Expert draws like Advanced (smart.js source(): take the top of the discard pile
// when keeping it is worth enough, otherwise the stock). This takes draws from games between Expert players, where both
// were open (the pile isn't empty and its top isn't a card the player threw away), and rates both with many play-outs
// to the end of the game, the Expert playing on (as headroom.js does for plays and discards).
//
// Only draws before the turn's play: the draws after a lay-down or a steal (drawing back up to the target) end the turn
// differently and aren't covered.
//
// The play-outs are split in two: one half picks the better draw, the other half measures how much better it is than
// the Expert's (an honest, if cautious, estimate; picked and measured on all play-outs it flatters).
//
// Run with: node game/headroom-draws.js [positions] [play-outs per option]
//   → game/results/headroom-draws.json; prints a running estimate every 25 positions

const os = require('os');
const fs = require('fs');
const path = require('path');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const R = require('./rules.js');
const { VARIANTS } = require('./variants.js');
const { learned } = require('./learned.js');
const { view } = require('./ai.js');

const cfg = { ...R.BASE, ...VARIANTS.find(v => v.name === 'fun').changes, maxTurns: 600 };
const model = JSON.parse(fs.readFileSync(path.join(__dirname, 'results', 'learned-fun.json'), 'utf8')).model;
const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
const seeded = seed => () => {  // mulberry32
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

if (!isMainThread) {
  const { positions, n, seed0 } = workerData;
  const expert = learned(cfg, model);
  const turn = (s, random, taken0 = null) => {
    let first = !!taken0;
    R.takeTurn(s, cfg, (st, h, m) => expert.source(st, h, m), (st, h, t, np) => {
      // the rest of a turn that began before the play-out: cards already taken from the pile this turn stay taken
      if (first) { first = false; t = new Set([...t, ...taken0]); }
      return expert.decide(st, cfg, h, t, np);
    }, random, (st, h, c, m) => expert.keep(st, h, c, m));
  };
  // The result for `me` (1, ½, 0) of each play-out after drawing from `source` with `hand` (before the draw) and the
  // cards already taken from the pile this turn
  const playOuts = (state, me, hand, taken, source) => {
    const results = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      const random = seeded(seed0 + k), s = view(state, me, random);
      const h = hand.slice(), t = new Set(taken);
      if (source === 'discard') { const c = s.discard.pop(); h.push(c); t.add(c); s.picked?.[me].add(c); }
      else h.push(s.stock.pop());
      s.hands[me] = h;
      turn(s, random, t);
      while (s.winner === null) turn(s, random);
      results[k] = s.winner === me ? 1 : s.winner < 0 ? 0.5 : 0;
    }
    return results;
  };
  let done = 0;
  while (done < positions) {
    const s = R.newGame(cfg), stopAt = Math.floor(Math.random() * 30);
    let open = 0, found = null;
    while (s.winner === null && !found) {
      const me = s.turn, taken = new Set();
      let played = false;
      R.takeTurn(s, cfg, (st, h, m) => {
        const usual = expert.source(view(st, me), h, m);
        if (!played && !found && open++ === stopAt) {
          const top = st.discard[st.discard.length - 1];
          const r = { discard: playOuts(st, me, h, taken, 'discard'), stock: playOuts(st, me, h, taken, 'stock') };
          found = { r, usual, turn: st.turns, hand: h.length, need: m, top };
        }
        if (usual === 'discard') taken.add(st.discard[st.discard.length - 1]);
        return usual;
      }, (st, h, t, np) => { played = true; return expert.decide(view(st, me), cfg, h, t, np); },
      Math.random, (st, h, c, m) => expert.keep(view(st, me), h, c, m));
    }
    if (!found) continue;
    const { r, usual } = found, other = usual === 'discard' ? 'stock' : 'discard';
    const half = (a, odd) => mean(Array.from(a).filter((_, k) => k % 2 === +odd));
    const pick = half(r[other], false) > half(r[usual], false) ? other : usual;
    parentPort.postMessage({
      usual, turn: found.turn, need: found.need,
      chance: mean(Array.from(r[usual])),
      gainFull: Math.max(0, mean(Array.from(r[other])) - mean(Array.from(r[usual]))),  // flattering
      diff: mean(Array.from(r[other])) - mean(Array.from(r[usual])),                  // the other draw minus the Expert's
      honest: half(r[pick], true) - half(r[usual], true),
      switched: pick !== usual,
    });
    done++;
  }
  return;
}

const positions = Number(process.argv[2] ?? 400), n = Number(process.argv[3] ?? 2000);
const cores = os.cpus().length, rows = [], t0 = Date.now();
const pct = x => (100 * x).toFixed(2);
function summary(final) {
  const h = rows.map(r => r.honest), m = mean(h);
  const se = Math.sqrt(h.reduce((s, x) => s + (x - m) ** 2, 0) / (h.length - 1) / h.length);
  const lines = [`${rows.length}/${positions} draws, ${((Date.now() - t0) / 60000).toFixed(1)} min: chance given up per draw ${pct(m)} points ±${pct(1.96 * se)} (honest), ${pct(mean(rows.map(r => r.gainFull)))} (flattering)`];
  if (final) {
    for (const u of ['discard', 'stock']) {
      const g = rows.filter(r => r.usual === u);
      if (g.length) lines.push(`  when the Expert ${u === 'discard' ? 'takes the discard' : 'draws from the stock'} (${g.length}, ${(100 * g.length / rows.length).toFixed(0)}%): ${pct(mean(g.map(r => r.honest)))} points given up; the other draw would ${mean(g.map(r => r.diff)) >= 0 ? 'gain' : 'lose'} ${pct(Math.abs(mean(g.map(r => r.diff))))} points on average; the other draw is better in ${(100 * mean(g.map(r => +(r.diff > 0)))).toFixed(0)}%`);
    }
    lines.push(`  draws where it gives up more than 3 points: ${(100 * mean(rows.map(r => +(r.honest > 0.03)))).toFixed(0)}%`);
  }
  console.log(lines.join('\n'));
}
Promise.all(Array.from({ length: cores }, (_, i) => new Promise((done, fail) => {
  const share = Math.floor(positions / cores) + (i < positions % cores ? 1 : 0);
  const w = new Worker(__filename, { workerData: { positions: share, n, seed0: 1e6 * (i + 1) } });
  w.on('message', r => { rows.push(r); if (rows.length % 25 === 0 && rows.length < positions) summary(false); });
  w.on('error', fail); w.on('exit', done);
}))).then(() => {
  summary(true);
  fs.writeFileSync(path.join(__dirname, 'results', 'headroom-draws.json'), JSON.stringify({ n, rows }, null, 1));
});
