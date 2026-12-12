// The excitement measures in the report, computed from a set of games in the shared results format
// (lib/results.js). Used by the game-design experiments.
//
// Games have very different lengths, so measures are taken at the same fraction of each game ("10% of the way through").
// Chances are always for the first of a game's two sides; swings and doubt don't depend on which side that is.

const mean = xs => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
const round = (x, places = 1) => +x.toFixed(places);
const range = (from, to, step) => Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => round(from + i * step, 3));

function analyse(games) {
  const decisive = games.filter(g => g.result !== 0.5);
  const winnerLine = g => g.result === 1 ? g.scores : g.scores.map(s => 1 - s);
  const moves = g => g.scores.length - 1;  // the last score is the final result
  const at = (scores, f) => scores[Math.min(scores.length - 2, Math.round((scores.length - 2) * f))];
  // Swings are measured on the chances averaged over each pair of moves. Estimated chances (checkers) wobble a few
  // points from move to move, and adding up every small move would count that noise as excitement.
  const smooth = scores => scores.map((s, i) => i === 0 || i === scores.length - 1 ? s : (s + scores[i - 1]) / 2);
  const swings = g => { const s = smooth(g.scores); return s.slice(1).map((v, i) => Math.abs(v - s[i])); };
  const share = (xs, test) => 100 * mean(xs.map(x => +test(x)));

  // How open the result still is: twice the chance that the most likely result (win, loss or draw) doesn't happen,
  // up to 100%. In a game without draws that's 100% at 50/50 and 0% once settled. A likely draw counts as settled.
  const doubtAt = (g, f) => {
    const i = Math.min(g.scores.length - 2, Math.round((g.scores.length - 2) * f));
    const draw = g.draws ? g.draws[i] : 0, win = g.scores[i] - draw / 2, loss = 1 - win - draw;
    return Math.min(1, 2 * (1 - Math.max(win, draw, loss)));
  };
  const doubt = range(0, 1, 0.02).map(f => [100 * f, 100 * mean(games.map(g => doubtAt(g, f)))]);

  // How much the chance moves in each twentieth of the game, in points per 1% of the game
  const BINS = 20;
  const excitementByPart = Array.from({ length: BINS }, () => 0);
  for (const g of games) swings(g).forEach((swing, i) => {
    excitementByPart[Math.min(BINS - 1, Math.floor(BINS * i / moves(g)))] += 100 * swing / games.length;
  });
  const excitementCurve = excitementByPart.map((total, i) => [100 * (i + 0.5) / BINS, total / (100 / BINS)]);

  // Suspense before each move, where it's known exactly (dice games): the average in each twentieth of the game
  let suspenseCurve = null;
  if (games[0].suspense) {
    const sums = Array.from({ length: BINS }, () => [0, 0]);
    for (const g of games) g.suspense.forEach((s, i) => {
      const bin = sums[Math.min(BINS - 1, Math.floor(BINS * i / g.suspense.length))];
      bin[0] += 100 * s; bin[1]++;
    });
    suspenseCurve = sums.map(([total, n], i) => [100 * (i + 0.5) / BINS, total / n]);
  }

  // Of the games someone won, how many still had the winner behind at some point after this far through
  const lastBehind = decisive.map(g => {
    const line = winnerLine(g).slice(0, -1);
    let last = -1;
    line.forEach((s, i) => { if (s < 0.5) last = i; });
    return last < 0 ? -1 : last / (line.length - 1);
  });
  const undecided = range(0, 1, 0.02).map(f => [100 * f, share(lastBehind, last => last >= f)]);

  // Of the sides that reached this chance of winning, how many went on to lose
  const peaks = games.flatMap(g => [
    { top: Math.max(...g.scores.slice(0, -1)), lost: g.result === 0 },
    { top: 1 - Math.min(...g.scores.slice(0, -1)), lost: g.result === 1 },
  ]);
  const blown = range(0.5, 0.99, 0.01).map(t => {
    const reached = peaks.filter(p => p.top >= t);
    return [100 * t, reached.length >= 30 ? share(reached, p => p.lost) : null];
  });

  // Of the games someone won, how many winners were down to this chance or less at some point
  const lows = decisive.map(g => Math.min(...winnerLine(g).slice(0, -1)));

  // Falling far behind early, and coming back from it: a side down to 20% or less before the last quarter (on the
  // chances averaged over each pair of moves), and how often that side still won. This separates "nobody gets far
  // behind" from "nobody comes back": a low comeback rate can mean either.
  let earlyGames = 0, earlySides = 0, earlyWon = 0;
  for (const g of decisive) {
    const s = smooth(g.scores).slice(0, -1), cut = Math.floor(0.75 * s.length);
    let any = false;
    for (const side of [0, 1]) {
      const low = Math.min(...s.slice(0, cut).map(v => side === 0 ? v : 1 - v));
      if (low > 0.2) continue;
      any = true; earlySides++; earlyWon += (g.result === 1) === (side === 0);
    }
    earlyGames += any;
  }
  const fellBehind = { games: 100 * earlyGames / decisive.length, won: earlySides ? 100 * earlyWon / earlySides : null, cases: earlySides };
  const comebacks = range(0, 0.5, 0.01).map(x => [100 * x, share(lows, low => low <= x)]);

  const excitement = games.map(g => 100 * swings(g).reduce((a, b) => a + b, 0));
  const lateExcitement = games.map(g => 100 * swings(g).filter((_, i) => i >= 0.75 * moves(g)).reduce((a, b) => a + b, 0));
  const biggest = games.map(g => 100 * Math.max(...swings(g)));
  // A lead changes when the side at 55% or more drops to 45% or less, so wobbles around 50% don't count
  const leadChanges = (g, from = 0) => {
    let leader = 0, changes = 0;
    g.scores.forEach((s, i) => {
      const now = s >= 0.55 ? 1 : s <= 0.45 ? -1 : 0;
      if (now && leader && now !== leader && i >= from * moves(g)) changes++;
      if (now) leader = now;
    });
    return changes;
  };

  const summary = {
    'Games': games.length,
    'Draws': `${round(100 - 100 * decisive.length / games.length)}%`,
    'Moves (average)': Math.round(mean(games.map(moves))),
    'Excitement (points of swing)': Math.round(mean(excitement)),
    'Excitement in the last quarter': Math.round(mean(lateExcitement)),
    'Biggest single swing (average)': `${round(mean(biggest))} pts`,
    'Lead changes': round(mean(games.map(g => leadChanges(g)))),
    'Lead changes in the last quarter': round(mean(games.map(g => leadChanges(g, 0.75)))),
    'Winner behind in the last 10%': `${round(share(lastBehind, last => last >= 0.9))}%`,
    'Lost after reaching 90%': `${round(blown.find(([t]) => t === 90)[1] ?? NaN)}%`,
    'Winner was at 20% or less': `${round(share(lows, low => low <= 0.2))}%`,
    'Someone at 20% or less before the last quarter': `${round(fellBehind.games)}%`,
    '…and won from there': fellBehind.cases >= 30 ? `${round(fellBehind.won)}%` : `${fellBehind.cases ? round(fellBehind.won) + '%' : '–'} (${fellBehind.cases} cases)`,
    'Doubt at 90% of the way': `${round(doubt.find(([f]) => f === 90)[1])}%`,
  };

  // A few games to look at, picked evenly through the file so they aren't chosen for being interesting
  const samples = [0, 1, 2, 3].map(i => {
    const g = games[Math.floor(i * games.length / 4)];
    const step = Math.max(1, Math.ceil(g.scores.length / 250));
    return { result: g.result, sides: g.sides, moves: moves(g),
      line: g.scores.filter((_, j) => j % step === 0 || j === g.scores.length - 1).map((s, j, all) => [100 * j / (all.length - 1), round(100 * s, 2)]) };
  });

  const r = list => list.map(([x, y]) => [round(x, 2), y === null ? null : round(y, 2)]);
  return { summary, doubt: r(doubt), excitementCurve: r(excitementCurve), suspenseCurve: suspenseCurve && r(suspenseCurve),
    undecided: r(undecided), blown: r(blown), comebacks: r(comebacks), excitement: round(mean(excitement)),
    lateExcitement: round(mean(lateExcitement)), fellBehind: { games: round(fellBehind.games), won: fellBehind.won === null ? null : round(fellBehind.won),
      cases: fellBehind.cases }, samples };
}

module.exports = { analyse };
