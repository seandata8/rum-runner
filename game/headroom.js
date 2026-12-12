// How much better than the Expert (the learned player) could a player choose? Takes decisions from games between
// Expert players and rates the Expert's favourite options for each with many full play-outs (grandmaster.js rate()),
// then measures how much chance of winning the Expert's choice gives up against the best of them.
//
// Picking the best of several noisy estimates flatters it, so the play-outs are split in two: one half picks the best
// option, the other half measures how much better it is than the Expert's choice (an honest, if cautious, estimate).
//
// Run with: node game/headroom.js [positions] [play-outs per option] [options per position]
//   → game/results/headroom.json

const os = require('os');
const fs = require('fs');
const path = require('path');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const R = require('./rules.js');
const { VARIANTS } = require('./variants.js');
const { learned } = require('./learned.js');
const { view } = require('./ai.js');
const { grandmaster } = require('./grandmaster.js');

const cfg = { ...R.BASE, ...VARIANTS.find(v => v.name === 'fun').changes, maxTurns: 600 };
const model = JSON.parse(fs.readFileSync(path.join(__dirname, 'results', 'learned-fun.json'), 'utf8')).model;
const mean = a => a.reduce((s, x) => s + x, 0) / a.length;

if (!isMainThread) {
  const { positions, n, top } = workerData;
  const expert = learned(cfg, model), judge = grandmaster(cfg, model, { n, top });
  let done = 0;
  while (done < positions) {
    // a game between Experts, stopping at one decision chosen at random
    const s = R.newGame(cfg), stopAt = 2 + Math.floor(Math.random() * 40);
    let decisions = 0, found = null;
    while (s.winner === null && !found) {
      const me = s.turn;
      R.takeTurn(s, cfg, (st, h, m) => expert.source(view(st, me), h, m), (st, h, t, np) => {
        if (!np && !found && decisions++ === stopAt) {
          const seen = view(st, me), list = judge.rate(seen, h, t);
          if (list.length >= 2) found = { list, turn: st.turns, melds: st.sides[me].length, theirs: st.sides[1 - me].length };
        }
        return expert.decide(view(st, me), cfg, h, t, np);
      }, Math.random, (st, h, c, m) => expert.keep(view(st, me), h, c, m));
    }
    if (!found) continue;
    const { list } = found;
    const half = (r, odd) => mean(Array.from(r).filter((_, k) => k % 2 === +odd));
    const pick = list.reduce((a, b) => half(b.results, false) > half(a.results, false) ? b : a);
    parentPort.postMessage({
      turn: found.turn, melds: found.melds, theirs: found.theirs, options: list.length,
      expert: list[0].chance,
      bestFull: Math.max(...list.map(c => c.chance)) - list[0].chance,       // flattering
      honest: half(pick.results, true) - half(list[0].results, true),         // picked on one half, measured on the other
      expertBest: pick === list[0],
      kind: list[0].option.play?.kind ?? 'discard',
    });
    done++;
  }
  return;
}

const positions = Number(process.argv[2] ?? 200), n = Number(process.argv[3] ?? 2000), top = Number(process.argv[4] ?? 4);
const cores = os.cpus().length, rows = [], t0 = Date.now();
Promise.all(Array.from({ length: cores }, (_, i) => new Promise((done, fail) => {
  const w = new Worker(__filename, { workerData: { positions: Math.ceil(positions / cores) - (i < Math.ceil(positions / cores) * cores - positions ? 1 : 0), n, top } });
  w.on('message', r => rows.push(r)); w.on('error', fail); w.on('exit', done);
}))).then(() => {
  const honest = rows.map(r => r.honest), m = mean(honest);
  const se = Math.sqrt(honest.reduce((s, x) => s + (x - m) ** 2, 0) / (honest.length - 1) / honest.length);
  const pct = x => (100 * x).toFixed(2);
  console.log(`${rows.length} decisions, ${n} play-outs for each of up to ${top} options, ${((Date.now() - t0) / 60000).toFixed(1)} min`);
  console.log(`Expert's choice was also the best: ${(100 * mean(rows.map(r => +r.expertBest))).toFixed(0)}%`);
  console.log(`Chance given up per decision: ${pct(m)} points ±${pct(1.96 * se)} (honest); ${pct(mean(rows.map(r => r.bestFull)))} (flattering)`);
  for (const k of ['discard', 'meld', 'steal']) {
    const g = rows.filter(r => r.kind === k);
    if (g.length) console.log(`  when the Expert would ${k === 'discard' ? 'discard' : k === 'meld' ? 'lay down a cask' : 'steal'}: ${pct(mean(g.map(r => r.honest)))} points (${g.length} decisions)`);
  }
  const big = honest.filter(x => x > 0.03).length;
  console.log(`Decisions where it gives up more than 3 points: ${(100 * big / rows.length).toFixed(0)}%`);
  fs.writeFileSync(path.join(__dirname, 'results', 'headroom.json'), JSON.stringify({ n, top, rows }, null, 1));
});
