// Grandmaster: the learned player (learned.js) with look-ahead on top.
//
// For each choice of how to finish its turn (lay down, steal, discard), the learned model first picks its `top` most
// promising options. Each of those is then played out to the end of the game `n` times, with the learned player on
// both sides, each time with the cards Grandmaster can't see (the opponent's hand and the stock) dealt at random from
// what it hasn't seen (ai.js view()), so it never uses information a human in its seat wouldn't have. Every option is
// played out on the same n deals, so options are compared on equal luck, and the difference between two options is
// measured deal by deal, which takes out most of the noise.
//
// With `depth`, a play-out stops after that many more decisions (plays or discards, both players') and the learned
// model's estimate of the chances from there stands in for the result: far quicker, and far less noisy than one game's
// win or loss, at the price of trusting the model beyond the horizon. (Two players only; otherwise play-outs go to the end.)
//
// It keeps the learned model's favourite unless another option wins clearly more often: by more than `z` standard
// errors of that deal-by-deal difference. Draws (stock or discard pile, and which card to keep) are the learned
// player's, which are Advanced's.
//
// rate(state, hand, taken) returns every candidate with its estimated chance of winning and that chance's standard
// error, for anything that wants to judge a move (such as a training mode).

const R = require('./rules.js');
const { learned, choiceFeatures, predict } = require('./learned.js');
const { view } = require('./ai.js');

const seeded = seed => () => {  // mulberry32
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// Options that leave the same position (the two decks hold two of every card) count once
const signature = (o, state) => [o.play?.kind ?? '-', (o.play?.cards ?? []).map(R.key).sort((a, b) => a - b).join(','),
  o.play?.from ? state.sides.findIndex(side => side.includes(o.play.from)) + ':' + o.play.from.cards.map(R.key).sort((a, b) => a - b).join(',') : '',
  o.discard === null || o.discard === undefined ? '-' : R.key(o.discard)].join('|');

function grandmaster(cfg, model, { n = 100, top = 4, z = 1, depth = Infinity } = {}) {
  const base = learned(cfg, model);
  let seeds = Math.floor(Math.random() * 1e9);
  const turn = (s, random, decide = (st, h, t, np) => base.decide(st, cfg, h, t, np)) =>
    R.takeTurn(s, cfg, (st, h, m) => base.source(st, h, m), decide, random, (st, h, c, m) => base.keep(st, h, c, m));

  // The candidates the model likes best, best first
  function candidates(state, hand, taken) {
    const options = R.finishes(state, cfg, hand, taken);
    if (!options.length) return [];
    const xs = choiceFeatures(state, cfg, hand, options), seen = new Set();
    return options.map((o, i) => ({ option: o, model: predict(model, xs[i]) }))
      .sort((a, b) => b.model - a.model)
      .filter(c => { const k = signature(c.option, state); if (seen.has(k)) return false; seen.add(k); return true; })
      .slice(0, top);
  }

  // The learned model's estimate of the chance of winning for the player about to choose (1 if they can go out)
  function value(state, hand, taken) {
    const me = state.turn, options = R.finishes(state, cfg, hand, taken);
    if (!options.length) return 0.5;
    if (options.some(o => hand.length - (o.play ? o.play.cards.length : 0) - (o.discard === null ? 0 : 1) === 0
      && R.canGoOutWith(o.play, cfg, state.sides[me].length))) return 1;
    const xs = choiceFeatures(state, cfg, hand, options);
    return Math.max(...xs.map(x => predict(model, x)));
  }

  // The result (1 win, ½ unfinished, 0 loss, or the model's estimate at the horizon) of each of the n play-outs after
  // finishing the turn with `option`
  const CUT = {};
  function playOuts(state, hand, option, from) {
    const me = state.turn, results = new Float64Array(n), horizon = state.hands.length === 2 ? depth : Infinity;
    for (let k = 0; k < n; k++) {
      const random = seeded(from + k), s = view(state, me, random);
      s.hands[me] = hand.slice();  // already drawn up, so the turn goes straight to the decision
      let first = true, decisions = 0;
      const decide = (st, h, t, np) => {
        if (first && !np) { first = false; return option; }
        if (!np && decisions++ >= horizon) { const v = value(st, h, t); CUT.v = st.turn === me ? v : 1 - v; throw CUT; }
        return base.decide(st, cfg, h, t, np);
      };
      try {
        turn(s, random, decide);
        while (s.winner === null) turn(s, random, decide);
        results[k] = s.winner === me ? 1 : s.winner < 0 ? 0.5 : 0;
      } catch (e) {
        if (e !== CUT) throw e;
        results[k] = CUT.v;
      }
    }
    return results;
  }

  function rate(state, hand, taken) {
    const list = candidates(state, hand, taken), from = (seeds += n);
    for (const c of list) c.results = playOuts(state, hand, c.option, from);
    const mean = r => r.reduce((a, b) => a + b, 0) / r.length;
    const se = r => { const m = mean(r); return Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1) / r.length); };
    const first = list[0]?.results;
    for (const c of list) {
      c.chance = mean(c.results);
      c.se = se(c.results);
      const d = c.results.map((w, k) => w - first[k]);  // against the model's favourite, deal by deal
      c.gain = mean(d);
      c.gainSe = c === list[0] ? 0 : se(d);
    }
    return list;
  }

  return {
    source: base.source,
    keep: base.keep,
    rate,
    decide(state, cfg2, hand, taken, noPlay = false) {
      if (noPlay) return base.decide(state, cfg, hand, taken, true);  // the discard after drawing back up
      const usual = base.decide(state, cfg, hand, taken);
      const me = state.turn, left = hand.length - (usual.play ? usual.play.cards.length : 0) - (usual.discard === null ? 0 : 1);
      if (left === 0 && R.canGoOutWith(usual.play, cfg, state.sides[me].length)) return usual;  // it goes out
      const list = rate(state, hand, taken);
      if (list.length < 2) return usual;
      let best = list[0];
      for (const c of list.slice(1)) if (c.gain - z * c.gainSe > 0 && c.gain > best.gain) best = c;
      return best.option;
    },
  };
}

module.exports = { grandmaster };
