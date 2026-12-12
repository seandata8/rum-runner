// Rum-Runner with any number of players (cfg.players): plays games, fits a spectator's win-chance model, and measures
// drama the same way for 2, 3 or more players, so the games can be compared like for like.
//
// The win-chance model is a conditional logit: each player gets a score from their own hand's readiness (readiness.js,
// seen by a spectator who sees every hand) and how many turns until they move, and each player's chance is their
// share, exp(score) / the sum over all players. With two players this is the usual logistic model on the difference.
// It is fitted on half the games and gives the chances for the other half.
//
// Drama, with chances c_p for each player p before each turn (the last entry is the result):
//   excitement     total swing: half the sum over players of how much each chance moved, summed over the game (with
//                  two players, exactly how much the first player's chance moved), in points
//   lead changes   a player becomes the clear leader when they are 10 points ahead of everyone else (with two
//                  players: 55% to 45%); a change is a new clear leader
//   winner behind  the winner was not the favourite at some point in the last 10% of the game
//   open at 90%    how open the result still is 90% of the way through: 1 - the favourite's chance, scaled so an even
//                  game is 100% and a settled one 0% (with two players, twice the underdog's chance)
//   comeback       the winner was down to 40% of a fair share or less (two players: 20%; three: 13.3%)
//   fell behind    someone was down to 40% of a fair share before the last quarter, and how often they won
// Run with: node game/multi.js <study name> '<[{"label", "changes", "lineup"?}] as JSON>' [games]
//   → game/results/<study name>.md and .json

const fs = require('fs');
const path = require('path');
const R = require('./rules.js');
const { readiness } = require('./readiness.js');
const { smart, context, exposure } = require('./smart.js');
const { greedy } = require('./greedy.js');
const { view } = require('./ai.js');
const { VARIANTS } = require('./variants.js');
const { learned } = require('./learned.js');
const models = {};

const mean = xs => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;

function agent(name, cfg) {
  if (name === 'greedy') return greedy;
  const inner = name.startsWith('learned:')
    ? learned(cfg, (models[name] ??= JSON.parse(fs.readFileSync(name.slice(8), 'utf8')).model))
    : smart(cfg, name.startsWith('smart:') ? JSON.parse(name.slice(6)) : {});  // smart:<weights as JSON>
  return {
    source: (s, hand, need) => inner.source(view(s, s.turn), hand, need),
    keep: (s, hand, cards, need) => inner.keep(view(s, s.turn), hand, cards, need),
    decide: (s, c, hand, taken, noPlay) => inner.decide(view(s, s.turn), cfg, hand, taken, noPlay),
  };
}

// One game. lineup: a player name per seat. Records, before each turn, every player's readiness.
function playGame(cfg, lineup) {
  const state = R.newGame(cfg), n = cfg.players, agents = lineup.map(p => agent(p, cfg));
  // a meld forced by a reshuffle (cfg.meldOnReshuffle): Advanced and Expert lay down the one fewest unseen cards
  // could steal; Casual the smallest (the default)
  state.forcedChoice = (s, p, hand, options) => {
    if (lineup[p] === 'greedy') return null;
    const ctx = context(view(s, p), p, cfg, hand);
    return options.reduce((a, b) => exposure(b.meld, ctx) < exposure(a.meld, ctx) ? b : a);
  };
  const snap = () => ({ turn: state.turn, r: state.hands.map((_, p) => readiness(state, cfg, p)) });
  const snaps = [snap()];
  let steals = 0, melds = 0, stealsFromLeader = 0, reshuffles = 0;
  const stealsFrom = new Array(n).fill(0);
  while (state.winner === null) {
    const me = state.turn, a = agents[me];
    const stockBefore = state.stock.length;
    // whose melds are stolen: the owner, read before the turn moves the meld
    const sidesBefore = state.sides.map(side => side.slice());
    const handsBefore = state.hands.map(h => h.length), targets = state.hands.map((_, p) => R.target(state, p, cfg));
    const { plays = [] } = R.takeTurn(state, cfg, (s, h, k) => a.source(s, h, k),
      (s, h, t, np) => a.decide(s, cfg, h, t, np), Math.random, (s, h, c, k) => a.keep(s, h, c, k));
    if (state.stock.length > stockBefore + 1) reshuffles++;
    for (const p of plays) {
      if (p?.kind === 'meld') melds++;
      if (p?.kind !== 'steal') continue;
      steals++;
      const owner = sidesBefore.findIndex(side => side.includes(p.from));
      stealsFrom[(owner - me + n) % n]++;
      // the leader: the opponent with the fewest melds still to make (target), then fewest cards
      const opps = sidesBefore.map((_, q) => q).filter(q => q !== me);
      const lead = opps.reduce((x, y) => (targets[y] - targets[x] || handsBefore[y] - handsBefore[x]) < 0 ? y : x);
      if (owner === lead) stealsFromLeader++;
    }
    if (state.winner === null) snaps.push(snap());
  }
  return { lineup, winner: state.winner, turns: state.turns, steals, melds, forced: state.forced ?? 0, stealsFromLeader, stealsFrom, reshuffles, snaps };
}

// ---- The win-chance model ----

const oneHot = (x, k) => Array.from({ length: k }, (_, i) => +(Math.min(x, k - 1) === i));
function playerFeatures(snap, p, n) {
  const r = snap.r[p], wait = (p - snap.turn + n) % n;  // 0: about to move
  const side = [...oneHot(r.out, 5).slice(1), r.target / 7, r.melds / 4, r.ready / 2, r.near / 3, Math.min(r.outs, 12) / 12, r.draws / 4];
  return [...side, ...side.map(x => x * +(wait === 0)), ...oneHot(wait, n).slice(1)];
}
const scoresFor = (w, snap, n) => {
  const u = snap.r.map((_, p) => playerFeatures(snap, p, n).reduce((s, x, i) => s + x * w[i], 0));
  const top = Math.max(...u), e = u.map(x => Math.exp(x - top)), z = e.reduce((a, b) => a + b, 0);
  return e.map(x => x / z);
};
function fit(games, n, steps = 250) {
  const rows = [];
  for (const g of games) for (let i = 0; i < g.snaps.length; i += 2) rows.push({ f: g.snaps[i].r.map((_, p) => playerFeatures(g.snaps[i], p, n)), y: g.winner });
  const k = rows[0].f[0].length, w = new Array(k).fill(0), m = w.map(() => 0), v = w.map(() => 0);
  for (let step = 1; step <= steps; step++) {
    const grad = w.map(() => 0);
    for (const { f, y } of rows) {
      const u = f.map(x => x.reduce((s, xi, i) => s + xi * w[i], 0)), top = Math.max(...u);
      const e = u.map(x => Math.exp(x - top)), z = e.reduce((a, b) => a + b, 0);
      f.forEach((x, p) => { const err = +(p === y) - e[p] / z; for (let i = 0; i < k; i++) grad[i] += err * x[i]; });
    }
    for (let i = 0; i < k; i++) {
      const gi = grad[i] / rows.length;
      m[i] = 0.9 * m[i] + 0.1 * gi; v[i] = 0.999 * v[i] + 0.001 * gi * gi;
      w[i] += 0.05 * (m[i] / (1 - 0.9 ** step)) / (Math.sqrt(v[i] / (1 - 0.999 ** step)) + 1e-8);
    }
  }
  return w;
}

// ---- Drama ----

function drama(games, w, n) {
  const fair = 1 / n, low = 0.4 * fair;
  const lines = games.map(g => {
    const c = g.snaps.map(s => scoresFor(w, s, n));
    c.push(Array.from({ length: n }, (_, p) => +(p === g.winner)));
    // averaged over each pair of turns, as in the report (so a model's turn-to-turn wobble isn't counted as excitement)
    return c.map((x, i) => i === 0 || i === c.length - 1 ? x : x.map((v, p) => (v + c[i - 1][p]) / 2));
  });
  const per = lines.map((c, gi) => {
    const g = games[gi], T = c.length - 1;  // turns (the last entry is the result)
    const swing = c.slice(1).map((x, i) => x.reduce((s, v, p) => s + Math.abs(v - c[i][p]), 0) / 2);
    const leaderAt = x => { const s = [...x].sort((a, b) => b - a); return s[0] - s[1] >= 0.1 ? x.indexOf(s[0]) : -1; };
    let leader = -1, changes = 0;
    for (const x of c) { const l = leaderAt(x); if (l >= 0 && leader >= 0 && l !== leader) changes++; if (l >= 0) leader = l; }
    const play = c.slice(0, -1), at = f => play[Math.min(play.length - 1, Math.round((play.length - 1) * f))];
    const won = g.winner, fav = x => x[won] < Math.max(...x.filter((_, p) => p !== won));
    const lastBehind = play.reduce((last, x, i) => fav(x) ? i : last, -1);
    const x90 = at(0.9);
    const cut = Math.floor(0.75 * play.length);
    const fell = new Set(); play.slice(0, cut).forEach(x => x.forEach((v, p) => { if (v <= low) fell.add(p); }));
    const reached90 = new Set(); play.forEach(x => x.forEach((v, p) => { if (v >= 0.9) reached90.add(p); }));
    return {
      excitement: 100 * swing.reduce((a, b) => a + b, 0),
      late: 100 * swing.filter((_, i) => i >= 0.75 * T).reduce((a, b) => a + b, 0),
      changes, behind10: lastBehind >= 0 && lastBehind / Math.max(1, play.length - 1) >= 0.9,
      open90: (1 - Math.max(...x90)) / (1 - fair),
      comeback: Math.min(...play.map(x => x[won])) <= low,
      fell: fell.size > 0, fellCases: fell.size, fellWon: +fell.has(won),
      blown: [...reached90].filter(p => p !== won).length, reached90: reached90.size,
    };
  });
  const sum = k => per.reduce((s, x) => s + x[k], 0);
  const excitement = mean(per.map(x => x.excitement));
  return {
    excitement, lateShare: 100 * mean(per.map(x => x.late)) / excitement,
    leadChanges: mean(per.map(x => x.changes)), behind10: 100 * mean(per.map(x => +x.behind10)),
    open90: 100 * mean(per.map(x => x.open90)), comeback: 100 * mean(per.map(x => +x.comeback)),
    fell: 100 * mean(per.map(x => +x.fell)), fellWon: sum('fellCases') ? 100 * sum('fellWon') / sum('fellCases') : null,
    fellCases: sum('fellCases'), lost90: sum('reached90') ? 100 * sum('blown') / sum('reached90') : null,
  };
}

// ---- Running a study ----

function study(cfg, lineup, count) {
  const n = cfg.players, games = [];
  for (let i = 0; i < count; i++) {
    const seats = lineup.map((_, s) => lineup[(s + i) % n]);  // each player type sits in each seat in turn
    games.push(playGame(cfg, seats));
  }
  return games;
}

function summarise(cfg, games) {
  const n = cfg.players, done = games.filter(g => g.winner >= 0);
  const half = Math.floor(done.length / 2), w = fit(done.slice(0, half), n);
  const seatWins = Array.from({ length: n }, (_, p) => 100 * mean(done.map(g => +(g.winner === p))));
  const steals = mean(games.map(g => g.steals));
  return {
    turns: mean(games.map(g => g.turns)), rounds: mean(games.map(g => g.turns)) / n,
    median: [...games.map(g => g.turns)].sort((a, b) => a - b)[Math.floor(games.length / 2)],
    unfinished: 100 * (games.length - done.length) / games.length,
    steals, stealsPerRound: steals / mean(games.map(g => g.turns / n)), melds: mean(games.map(g => g.melds)),
    fromLeader: 100 * games.reduce((s, g) => s + g.stealsFromLeader, 0) / Math.max(1, games.reduce((s, g) => s + g.steals, 0)),
    reshuffles: mean(games.map(g => g.reshuffles)), forced: mean(games.map(g => g.forced)),
    seatWins, firstSeat: seatWins[0], ...drama(done.slice(half), w, n),
  };
}

// How often a lineup's first player type wins (each type rotating through the seats)
function share(cfg, lineup, count) {
  const games = study(cfg, lineup, count).filter(g => g.winner >= 0);
  const wins = games.filter(g => g.lineup[g.winner] === lineup[0] && (lineup.filter(x => x === lineup[0]).length === 1)).length;
  return { score: 100 * wins / games.length, margin: 196 * Math.sqrt((wins / games.length) * (1 - wins / games.length) / games.length) };
}

module.exports = { playGame, study, summarise, share, fit, drama, scoresFor };

if (require.main === module) {
  const [name, spec, countArg] = process.argv.slice(2), count = Number(countArg ?? 3000);
  const base = { ...R.BASE, ...VARIANTS.find(v => v.name === 'fun').changes };
  const versions = JSON.parse(spec), out = [];
  const log = (...a) => console.error(`[${Math.round(process.uptime())}s]`, ...a);
  for (const v of versions) {
    const cfg = { ...base, ...v.changes }, n = cfg.players ?? 2;
    cfg.players = n; cfg.maxTurns = 300 * n;
    // v.advanced: weights for the Advanced player (such as {"stallBonus": 0}, without its standoff breaker)
    const A = v.advanced ? `smart:${JSON.stringify(v.advanced)}` : 'smart';
    const adv = summarise(cfg, study(cfg, Array(n).fill(A), count));
    const cas = summarise(cfg, study(cfg, Array(n).fill('greedy'), count));
    const oneAdv = share(cfg, [A, ...Array(n - 1).fill('greedy')], Math.round(count / 2));
    const oneCas = share(cfg, ['greedy', ...Array(n - 1).fill(A)], Math.round(count / 2));
    // with a learned player for these rules (v.model: the name given to train-learned.js): games between learned
    // players, and one learned player against Advanced or Casual players
    let lrn = null, oneLrn = null, oneLrnCas = null;
    if (v.model) {
      const file = `learned:${path.join(__dirname, 'results', `learned-${v.model}.json`)}`;
      lrn = summarise(cfg, study(cfg, Array(n).fill(file), count));
      oneLrn = share(cfg, [file, ...Array(n - 1).fill(A)], Math.round(count / 2));
      oneLrnCas = share(cfg, [file, ...Array(n - 1).fill('greedy')], Math.round(count / 2));
    }
    out.push({ label: v.label, players: n, adv, cas, lrn, oneAdv, oneCas, oneLrn, oneLrnCas });
    log(v.label, JSON.stringify({ turns: adv.turns, rounds: adv.rounds, unfinished: adv.unfinished, steals: adv.steals,
      excitement: adv.excitement, oneAdv: oneAdv.score, oneCas: oneCas.score }));
  }
  fs.writeFileSync(path.join(__dirname, 'results', `${name}.json`), JSON.stringify(out, null, 1));
  const f = (x, d = 1) => x === null || x === undefined || Number.isNaN(x) ? '–' : x.toFixed(d);
  const table = (title, key) => {
    const rows = [
      ['Turns, all players (median)', o => `${f(o[key].turns, 0)} (${o[key].median})`],
      ['Rounds (turns each)', o => f(o[key].rounds, 0)],
      ['Unfinished', o => `${f(o[key].unfinished)}%`],
      ['Steals a game', o => f(o[key].steals)],
      ['Steals a round', o => f(o[key].stealsPerRound, 2)],
      ['Melds laid down a game', o => f(o[key].melds)],
      ['Steals taken from the leader', o => `${f(o[key].fromLeader, 0)}%`],
      ['Stock reshuffles a game', o => f(o[key].reshuffles, 2)],
      ['Melds forced by a reshuffle', o => f(o[key].forced, 2)],
      ['Wins by seat (1st, 2nd, ...)', o => o[key].seatWins.map(x => f(x, 0) + '%').join(' / ')],
      ['Excitement (points of swing)', o => f(o[key].excitement, 0)],
      ['Share in the last quarter', o => `${f(o[key].lateShare, 0)}%`],
      ['Lead changes', o => f(o[key].leadChanges)],
      ['Winner not the favourite in the last 10%', o => `${f(o[key].behind10, 0)}%`],
      ['Result open at 90%', o => `${f(o[key].open90, 0)}%`],
      ['Lost after reaching 90%', o => `${f(o[key].lost90)}%`],
      ['Comeback (winner down to 40% of a fair share)', o => `${f(o[key].comeback, 0)}%`],
      ['Someone that far down before the last quarter', o => `${f(o[key].fell, 0)}%`],
      ['…and won from there', o => `${f(o[key].fellWon, 0)}%`],
    ];
    return [`## ${title}`, '', `| | ${out.map(o => o.label).join(' | ')} |`, `|---|${out.map(() => '---|').join('')}`,
      ...rows.map(([l, fn]) => `| ${l} | ${out.map(fn).join(' | ')} |`), ''];
  };
  const md = [`# ${name} (Rum-Runner; changes on top of the rules being played now; ${count} games each)`, '',
    ...(out.every(o => o.lrn) ? table('Games between Expert players (the learned player trained for those rules)', 'lrn') : []),
    ...table('Games between Advanced players', 'adv'), ...table('Games between Casual players', 'cas'),
    '## Skill', '', `| | ${out.map(o => o.label).join(' | ')} |`, `|---|${out.map(() => '---|').join('')}`,
    `| Fair share | ${out.map(o => f(100 / o.players, 0) + '%').join(' | ')} |`,
    `| One Advanced against Casual players wins | ${out.map(o => `${f(o.oneAdv.score)}% ±${f(o.oneAdv.margin)}`).join(' | ')} |`,
    `| One Casual against Advanced players wins | ${out.map(o => `${f(o.oneCas.score)}% ±${f(o.oneCas.margin)}`).join(' | ')} |`,
    ...(out.every(o => o.lrn) ? [
      `| One Expert against Advanced players wins | ${out.map(o => `${f(o.oneLrn.score)}% ±${f(o.oneLrn.margin)}`).join(' | ')} |`,
      `| One Expert against Casual players wins | ${out.map(o => `${f(o.oneLrnCas.score)}% ±${f(o.oneLrnCas.margin)}`).join(' | ')} |`] : []),
    ''].join('\n');
  fs.writeFileSync(path.join(__dirname, 'results', `${name}.md`), md);
  console.log(md);
}
