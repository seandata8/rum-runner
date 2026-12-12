// How much room for skill a variant has: a look-ahead player against the design notes' rule of thumb (greedy).
// Run with: node game/lookahead.js <variant> [games] [play-outs per choice]
// Adds { lookahead: { games, score, margin } } to game/results/<variant>.json.
//
// The look-ahead player rates each way of finishing its turn, and each draw, by playing the game out `n` times with
// greedy players and picks the one that won most often. It doesn't see the opponent's hand: each play-out deals the
// opponent a random hand from the unseen cards (theirs and the stock). Every option is played out on the same `n`
// deals and shuffles, so the options are compared on equal luck, which takes out most of the noise.
// Ur's equivalent: Perfect Play beats the "Hold the middle" rule of thumb 79% of the time (75-85% against Ur's
// other rules of thumb). The look-ahead player is not perfect, so this is a lower bound on the room for skill.

const os = require('os');
const fs = require('fs');
const path = require('path');
const { fork } = require('child_process');
const R = require('./rules.js');
const { greedy, goesOut } = require('./players.js');

const keepGreedy = (s, hand, cards) => greedy.keep(s, hand, cards);
const seeded = seed => process.env.LA_FRESH ? Math.random : () => {  // mulberry32
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
// A copy of the game as `me` sees it, with the unseen cards (the opponent's hand and the stock) dealt at random
function clone(s, me, random) {
  if (process.env.LA_PEEK) return { ...s, hands: [s.hands[0].slice(), s.hands[1].slice()], sides: [s.sides[0].slice(), s.sides[1].slice()],
    stock: R.shuffle(s.stock.slice(), random), discard: s.discard.slice(), thrown: [new Set(s.thrown[0]), new Set(s.thrown[1])] };
  const them = 1 - me, unseen = R.shuffle([...s.hands[them], ...s.stock], random);
  const hands = [];
  hands[me] = s.hands[me].slice();
  hands[them] = unseen.splice(0, s.hands[them].length);
  return { ...s, hands, sides: [s.sides[0].slice(), s.sides[1].slice()], stock: unseen, discard: s.discard.slice(),
    thrown: [new Set(s.thrown[0]), new Set(s.thrown[1])] };
}
function playOut(s, cfg, random) {
  while (s.winner === null) R.takeTurn(s, cfg, (st, h, n) => greedy.source(st, h, n), (st, h, t, np) => greedy.decide(st, cfg, h, t, np), random, keepGreedy);
  return s.winner;
}

function lookahead(cfg, n) {
  let seeds = 1;
  return {
    source(state, hand) {
      const me = state.turn, wins = { discard: 0, stock: 0 }, base = (seeds += n);
      for (const option of ['discard', 'stock']) for (let k = 0; k < n; k++) {
        const random = seeded(base + k), s = clone(state, me, random);
        s.hands[me] = hand.slice();
        let first = true;
        R.takeTurn(s, cfg, (st, h, m) => { if (first) { first = false; return option; } return greedy.source(st, h, m); },
          (st, h, t, np) => greedy.decide(st, cfg, h, t, np), random, keepGreedy);
        wins[option] += playOut(s, cfg, random) === me;
      }
      return wins.discard > wins.stock ? 'discard' : 'stock';
    },
    keep: keepGreedy,
    decide(state, cfg2, hand, taken, noPlay = false) {
      if (noPlay) return greedy.decide(state, cfg, hand, taken, true);
      const me = state.turn, options = R.finishes(state, cfg, hand, taken);
      const out = options.find(o => goesOut(o, hand, cfg));
      if (out) return out;
      let best = options[0], bestWins = -1;
      const base = (seeds += n);
      for (const o of options) {
        let wins = 0;
        for (let k = 0; k < n; k++) {
          const random = seeded(base + k), s = clone(state, me, random);
          let rest = o.play ? hand.filter(c => !o.play.cards.includes(c)) : hand.slice();
          if (o.play) {
            if (o.play.kind === 'meld') s.sides[me].push(o.play.meld);
            else if (o.play.kind === 'add') s.sides[me][s.sides[me].indexOf(o.play.from)] = o.play.meld;
            else { s.sides[1 - me].splice(s.sides[1 - me].indexOf(o.play.from), 1); s.sides[me].push(o.play.meld); }
          }
          rest = rest.filter(c => c !== o.discard);
          s.discard.push(o.discard); s.thrown[me].add(o.discard % 52);
          s.hands[me] = rest; s.turns++; s.turn = 1 - me;
          wins += playOut(s, cfg, random) === me;
        }
        if (wins > bestWins) { bestWins = wins; best = o; }
      }
      return best;
    },
  };
}

function playMatch(cfg, games, n, offset) {
  let score = 0;
  for (let i = 0; i < games; i++) {
    const seat = (i + offset) % 2, agents = seat === 0 ? [lookahead(cfg, n), greedy] : [greedy, lookahead(cfg, n)];
    const s = R.newGame(cfg);
    while (s.winner === null) {
      const a = agents[s.turn];
      R.takeTurn(s, cfg, (st, h, m) => a.source(st, h, m), (st, h, t) => a.decide(st, cfg, h, t), Math.random, (st, h, c) => a.keep(st, h, c));
    }
    score += s.winner === seat ? 1 : s.winner === -1 ? 0.5 : 0;
  }
  return score;
}

if (process.argv[2] === '--child') {
  process.on('message', ({ cfg, games, n, offset }) => { process.send(playMatch(cfg, games, n, offset)); process.exit(0); });
} else if (require.main === module) {
  const { VARIANTS } = require('./variants.js');
  const [name, games = 400, n = 30] = process.argv.slice(2);
  const variant = VARIANTS.find(v => v.name === name);
  const cfg = { ...R.BASE, ...variant.changes };
  const cores = os.cpus().length, total = Number(games), t0 = Date.now();
  Promise.all(Array.from({ length: cores }, (_, k) => new Promise(done => {
    const child = fork(__filename, ['--child']);
    child.on('message', done);
    child.send({ cfg: { ...cfg, maxTurns: Math.max(cfg.maxTurns, 600) }, games: Math.floor(total / cores) + (k < total % cores ? 1 : 0), n: Number(n), offset: k });
  }))).then(scores => {
    const p = scores.reduce((a, b) => a + b, 0) / total, margin = 1.96 * Math.sqrt(p * (1 - p) / total);
    const file = path.join(__dirname, 'results', `${name}.json`);
    const summary = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { name };
    summary.lookahead = { games: total, playouts: Number(n), score: +(100 * p).toFixed(1), margin: +(100 * margin).toFixed(1) };
    fs.writeFileSync(file, JSON.stringify(summary, null, 2) + '\n');
    console.log(`${name}: look-ahead beats the rule of thumb ${(100 * p).toFixed(1)}% ± ${(100 * margin).toFixed(1)} (${Math.round((Date.now() - t0) / 1000)} s)`);
  });
}

module.exports = { lookahead };
