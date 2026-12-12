// The computer players for play.html. They never see the opponent's hand or the order of the stock: every decision is
// made on view(state, me), where the opponent's hand and the stock are shuffled together and dealt out again at
// random (keeping in the opponent's hand the cards everyone saw them take from the discard pile).
//
// Levels:
//   beginner  the rule of thumb (greedy.js), but half the time it throws away a random card
//   casual    the rule of thumb
//   strong    the smarter rule of thumb (smart.js)
//   expert    look-ahead on top of the smarter rule of thumb
//   learned   a learned model of the chance of winning, from where the player sits (learned.js)
// Look-ahead rates each way of finishing the turn by playing the game out n times with the smarter rule of thumb for
// both sides, each time with the unseen cards dealt at random, and picks the one that won most often. Every option is
// played out on the same n deals, so options are compared on equal luck, and it overrules the smarter rule of thumb
// only when the play-outs clearly say so (by more than `margin` × √n wins), so that noise doesn't pick the move.

const R = require('./rules.js');
const { greedy, goesOut } = require('./greedy.js');
const { smart } = require('./smart.js');
const { learned } = require('./learned.js');

const seeded = seed => () => {  // mulberry32
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// The game as player `me` may see it
function view(state, me, random = Math.random) {
  const n = state.hands.length, others = Array.from({ length: n - 1 }, (_, i) => (me + 1 + i) % n);
  const known = p => state.picked ? [...state.picked[p]].filter(c => state.hands[p].includes(c)) : [];
  const stock = state.stocks ? state.stocks.flat() : state.stock;  // (split stocks: duplicate.js)
  const unseen = R.shuffle([...others.flatMap(p => state.hands[p].filter(c => !known(p).includes(c))), ...stock], random);
  const hands = [];
  hands[me] = state.hands[me].slice();
  for (const p of others) hands[p] = [...known(p), ...unseen.splice(0, state.hands[p].length - known(p).length)];
  return { ...state, hands, sides: state.sides.map(side => side.slice()), stock: unseen, stocks: null,
    discard: state.discard.slice(), thrown: state.thrown.map(t => new Set(t)),
    picked: state.picked ? state.picked.map(p => new Set(p)) : undefined };
}

const greedyPlayer = cfg => ({
  source: (s, h, n) => greedy.source(s, h, n), keep: (s, h, c) => greedy.keep(s, h, c),
  decide: (s, c, h, t, np) => greedy.decide(s, cfg, h, t, np),
});

function lookahead(cfg, n, { margin = 1, policy = 'smart' } = {}) {
  const base = policy === 'greedy' ? greedyPlayer(cfg) : smart(cfg);
  let seeds = Math.floor(Math.random() * 1e9);
  const turn = (s, random, decide = base.decide) => R.takeTurn(s, cfg, (st, h, m) => base.source(st, h, m),
    (st, h, t, np) => decide(st, cfg, h, t, np), random, (st, h, c, m) => base.keep(st, h, c, m));
  return {
    source: base.source,
    keep: base.keep,
    decide(state, cfg2, hand, taken, noPlay = false) {
      if (noPlay) return base.decide(state, cfg, hand, taken, true);
      const me = state.turn, options = R.finishes(state, cfg, hand, taken);
      const out = options.find(o => goesOut(o, hand, cfg, state.sides[me].length));
      if (out || options.length < 2) return out ?? options[0];
      const usual = base.decide(state, cfg, hand, taken), from = (seeds += n);
      // Wins in n play-outs after finishing the turn with option o (the rest of the turn, such as drawing back up,
      // and the rest of the game played by the smarter rule of thumb)
      const rate = o => {
        let wins = 0;
        for (let k = 0; k < n; k++) {
          const random = seeded(from + k), s = view(state, me, random);
          s.hands[me] = hand.slice();  // already drawn up, so the turn goes straight to the decision
          let first = true;
          turn(s, random, (st, c, h, t, np) => {
            if (first && !np) { first = false; return o; }
            return base.decide(st, c, h, t, np);
          });
          while (s.winner === null) turn(s, random);
          wins += s.winner === me;
        }
        return wins;
      };
      const usualWins = rate(usual);
      let best = usual, bestWins = usualWins;
      for (const o of options) {
        if (o === usual) continue;
        const wins = rate(o);
        if (wins > bestWins) { bestWins = wins; best = o; }
      }
      return bestWins - usualWins > margin * Math.sqrt(n) ? best : usual;
    },
  };
}

function beginner(cfg) {
  return {
    source: (s, h, n) => greedy.source(s, h, n),
    keep: (s, h, c) => greedy.keep(s, h, c),
    decide(state, cfg2, hand, taken, noPlay = false) {
      const usual = greedy.decide(state, cfg, hand, taken, noPlay);
      if (Math.random() < 0.5) return usual;
      const alike = R.finishes(state, cfg, hand, taken, noPlay).filter(o => (o.play?.cards ?? []).join() === (usual.play?.cards ?? []).join() && o.play?.kind === usual.play?.kind);
      return alike.length ? alike[Math.floor(Math.random() * alike.length)] : usual;
    },
  };
}

const LEVELS = { beginner: 'Beginner', casual: 'Casual', advanced: 'Advanced', expert: 'Expert' };
function makeAI(level, cfg, options = {}) {
  if (level === 'beginner') return beginner(cfg);
  if (level === 'casual') return greedyPlayer(cfg);
  if (level === 'strong') return smart(cfg);
  if (level === 'learned') return learned(cfg, options.model);  // trained on one set of rules (train-learned.js)
  return lookahead(cfg, options.n ?? 40, options);
}

module.exports = { view, lookahead, beginner, makeAI, greedyPlayer, LEVELS };
