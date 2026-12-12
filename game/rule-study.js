// Compares versions of the rules: how each plays between Advanced players and between learned players trained on it
// (train-learned.js), and how its drama compares, measured as in the report (a spectator's win-chance model fitted on
// half the games, measured on the other half).
// Run with: node game/rule-study.js <study name> '<[{"label", "changes", "model"}, ...] as JSON>' [games]
//   (changes: on top of the rules being played now; model: the name given to train-learned.js)
//   → game/results/<study name>.md

const os = require('os');
const fs = require('fs');
const path = require('path');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const R = require('./rules.js');
const { playGame } = require('./game.js');

if (!isMainThread) {
  const { cfg, jobs } = workerData;
  for (const players of jobs) { const g = playGame(cfg, players); parentPort.postMessage(g); }
  return;
}

const { fit, predict } = require('./model.js');
const { analyse } = require('./lib/measures.js');
const { VARIANTS } = require('./variants.js');
const { match } = require('./duplicate.js');

function play(cfg, count, players) {
  const cores = os.cpus().length, games = [];
  const all = Array.from({ length: count }, (_, i) => i % 2 ? [players[1], players[0]] : players);
  return Promise.all(Array.from({ length: cores }, (_, core) => new Promise((done, fail) => {
    const w = new Worker(__filename, { workerData: { cfg, jobs: all.filter((_, i) => i % cores === core) } });
    w.on('message', g => games.push(g)); w.on('error', fail); w.on('exit', done);
  }))).then(() => games);
}
const mean = xs => xs.reduce((a, b) => a + b, 0) / xs.length;

function drama(games) {
  const rows = gs => gs.flatMap(g => g.stalled ? [] : g.rows.map((f, i) => ({ f, y: +((g.result === 1) === (g.movers[i] === 0)) })));
  const weights = fit(rows(games.filter((_, i) => i % 2 === 0)), 500);
  const measured = games.filter((g, i) => i % 2 === 1 && !g.stalled).map(g => {
    const scores = g.rows.map((f, i) => { const p = predict(weights, f); return g.movers[i] === 0 ? p : 1 - p; });
    return { sides: ['first', 'second'], result: g.result, scores: [...scores, g.result] };
  });
  return analyse(measured).summary;
}

function stats(games) {
  const done = games.filter(g => !g.stalled), turns = done.map(g => g.turns).sort((a, b) => a - b);
  const d = drama(games), n = s => parseFloat(String(s));
  return {
    turns: mean(turns), median: turns[turns.length >> 1], steals: mean(done.map(g => g.steals)), melds: mean(done.map(g => g.melds)),
    finalCards: mean(done.map(g => g.finalCards)), meldsBefore: mean(done.map(g => g.meldsBefore)),
    unfinished: 100 * (games.length - done.length) / games.length,
    late: 100 * n(d['Excitement in the last quarter']) / n(d['Excitement (points of swing)']), excitement: n(d['Excitement (points of swing)']),
    leadChanges: n(d['Lead changes']), behind10: n(d['Winner behind in the last 10%']), lost90: n(d['Lost after reaching 90%']),
    comeback: n(d['Winner was at 20% or less']), open90: n(d['Doubt at 90% of the way']),
    early20: n(d['Someone at 20% or less before the last quarter']), earlyWon: d['…and won from there'],
  };
}

(async () => {
  const study = process.argv[2], versions = JSON.parse(process.argv[3]), count = Number(process.argv[4] ?? 4000);
  const base = { ...R.BASE, ...VARIANTS.find(v => v.name === 'fun').changes, maxTurns: 600 };
  const t0 = Date.now(), log = (...a) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s]`, ...a);
  const out = [];
  for (const v of versions) {
    const cfg = { ...base, ...v.changes }, model = path.join(__dirname, 'results', `learned-${v.model}.json`);
    const adv = stats(await play(cfg, count, ['smart', 'smart']));
    const lrn = stats(await play(cfg, count, [`learned:${model}`, `learned:${model}`]));
    const advCasual = await match(cfg, 'smart', 'greedy', 1500);
    const lrnAdv = await match(cfg, `learned:${model}`, 'smart', 1500);
    const lrnCasual = await match(cfg, `learned:${model}`, 'greedy', 1500);
    out.push({ label: v.label, adv, lrn, advCasual: advCasual.score, lrnAdv: lrnAdv.score, lrnCasual: lrnCasual.score });
    log(v.label, JSON.stringify(out[out.length - 1]));
  }
  const f0 = x => x.toFixed(0), f1 = x => x.toFixed(1), pc = x => `${f0(x)}%`, pc1 = x => `${f1(x)}%`;
  const rows = [
    ['Turns (median)', s => `${f0(s.turns)} (${s.median})`], ['Steals a game', s => f1(s.steals)], ['Melds laid down a game', s => f1(s.melds)],
    ['Winning play (cards)', s => f1(s.finalCards)], ['Winner’s melds before going out', s => f1(s.meldsBefore)],
    ['Unfinished (600 turns)', s => pc1(s.unfinished)], ['Excitement', s => f0(s.excitement)], ['Share in the last quarter', s => pc(s.late)],
    ['Lead changes', s => f1(s.leadChanges)], ['Winner behind in the last 10%', s => pc(s.behind10)], ['Result open at 90%', s => pc(s.open90)],
    ['Lost after reaching 90%', s => pc1(s.lost90)], ['Comeback (winner at 20% or less)', s => pc(s.comeback)],
    ['Someone at 20% or less before the last quarter', s => pc1(s.early20)], ['…and won from there', s => s.earlyWon],
  ];
  const head = `| | ${out.map(o => o.label).join(' | ')} |`;
  const sep = `|---|${out.map(() => '---').join('|')}|`;
  const table = who => [head, sep, ...rows.map(([label, get]) => `| ${label} | ${out.map(o => get(o[who])).join(' | ')} |`)].join('\n');
  const md = [`# ${study} (Rum-Runner; changes on top of the rules being played now; ${count} games each)`, '',
    '## Games between Expert players (the learned player trained for those rules)', '', table('lrn'), '',
    '## Games between Advanced players', '', table('adv'), '',
    '## Skill (duplicate matches, 1500 deals each)', '', head, sep,
    `| Expert vs Advanced | ${out.map(o => pc1(100 * o.lrnAdv)).join(' | ')} |`,
    `| Advanced vs Casual | ${out.map(o => pc1(100 * o.advCasual)).join(' | ')} |`,
    `| Expert vs Casual | ${out.map(o => pc1(100 * o.lrnCasual)).join(' | ')} |`, ''].join('\n');
  fs.writeFileSync(path.join(__dirname, 'results', `${study}.md`), md);
  console.log(md);
})();
