// The learned player: a model of "my chance of winning from here", seen only from where a player sits (their own hand,
// the table, the discard pile, how many cards the opponent holds and which ones everyone saw them pick up), learned
// from games (train-learned.js). To choose, it looks at the position each way of finishing its turn would leave and
// takes the one the model rates highest: no play-outs, so it is fast enough for the browser.
//
// The position rated is the one just after the player's meld, steal or discard, before drawing back up: the draw is
// still to come and is part of what the model learns.

const R = require('./rules.js');
const { rankOf, suitOf, isJoker, key } = R;
const { readiness } = require('./readiness.js');
const { smart, throwsBack, extendsBy, optionScore, context, weightsFor } = require('./smart.js');

// ---- The position after a choice ----

function after(state, me, hand, option) {
  const sides = state.sides.map(side => side.slice());
  const play = option.play;
  let rest = hand;
  if (play) {
    rest = rest.filter(c => !play.cards.includes(c));
    if (play.kind === 'meld') sides[me].push(play.meld);
    else if (play.kind === 'add') sides[me][sides[me].indexOf(play.from)] = play.meld;
    else R.moveStolen({ sides }, me, play);
  }
  const discard = option.discard === null || option.discard === undefined ? state.discard : [...state.discard, option.discard];
  if (discard !== state.discard) rest = rest.filter(c => c !== option.discard);
  return { ...state, sides, discard, hand: rest };
}

// ---- Features (only what player `me` can see) ----

const NAMES = [];
// hint: how much worse the Advanced player rates this choice than its favourite (0 for its favourite), so the model
// starts from Advanced's judgement and learns where to depart from it
function features(pos, cfg, me, hint = 0) {
  const them = 1 - me, hand = pos.hand;
  const seen = new Array(53).fill(0);  // by key(): the 52 cards, and jokers
  for (const c of hand) seen[key(c)]++;
  for (const side of pos.sides) for (const m of side) for (const c of m.cards) seen[key(c)]++;
  for (const c of pos.discard) seen[key(c)]++;
  const unseen = c => Math.max(0, (isJoker(c) ? cfg.jokers ?? 0 : cfg.decks) - seen[key(c)]);
  // unseen cards that would extend meld m by one (anyone holding one can steal it)
  const wildSteal = cfg.jokers && cfg.jokerSteal !== false ? unseen(R.JOKER) : 0;  // unseen jokers could steal anything
  const extenders = m => wildSteal + extendersReal(m);
  const extendersReal = m => {
    if (m.type === 'set') { let n = 0; for (let s = 0; s < 4; s++) if (!(cfg.setDistinct && m.cards.some(c => suitOf(c) === s))) n += unseen(s * 13 + m.rank - 1); return n; }
    let n = 0;
    for (const p of [m.low - 1, m.high + 1]) if (p >= 1 && p <= 14) n += unseen(m.suit * 13 + (p === 14 ? 1 : p) - 1);
    return n;
  };
  // With more players, "them" is the opponent closest to going out (lowest target, then fewest cards over it, then
  // the next to play), the melds I can steal are every victim's, and pick-ups are every opponent's; a few features for
  // the others come at the end. With two players everything is as before.
  const n = pos.hands.length, opps = Array.from({ length: n - 1 }, (_, i) => (me + 1 + i) % n);
  const tOf = p => R.target({ sides: pos.sides }, p, cfg);
  const ranked = n === 2 ? [them] : [...opps].sort((a, b) => tOf(a) - tOf(b) || (pos.hands[a].length - tOf(a)) - (pos.hands[b].length - tOf(b)));
  const danger = ranked[0];
  const mine = pos.sides[me], theirs = pos.sides[danger];
  const stealFrom = n === 2 ? theirs : R.victims(pos, me, cfg).flatMap(v => pos.sides[v]);
  const t = tOf(me), tThem = tOf(danger);
  const r = readiness({ ...pos, turn: me }, cfg, me, hand);
  const myExposure = mine.reduce((s, m) => s + extenders(m), 0);
  const theirExposure = stealFrom.reduce((s, m) => s + extenders(m), 0);
  const stealable = stealFrom.filter(m => hand.some(c => extendsBy(c, m, cfg) === 1)).length;  // their melds I can steal now
  const dead = hand.filter(c => mine.some(m => extendsBy(c, m, cfg) === 1)).length;          // my cards that fit only my melds
  const top = pos.discard[pos.discard.length - 1];
  const topStealsMine = top !== undefined && mine.some(m => extendsBy(top, m, cfg) === 1) ? 1 : 0;
  const picked = pos.picked ? (n === 2 ? [them] : opps).flatMap(p => [...pos.picked[p]].filter(c => pos.hands[p].includes(c))) : [];
  const topNearPicked = top !== undefined && picked.some(c => rankOf(c) === rankOf(top)
    || (suitOf(c) === suitOf(top) && Math.abs(rankOf(c) - rankOf(top)) <= 2)) ? 1 : 0;
  const theirHand = pos.hands[danger].length, second = ranked[1];
  return [
    t / 7, mine.length / 6, (hand.length - t) / 4,
    +(r.out === 0), +(r.out === 1), +(r.out === 2), r.out / 5, r.play / 5, r.ready / 2, r.near / 3, Math.min(r.outs, 12) / 12,
    stealable / 3, dead / 3, myExposure / 12, mine.filter(m => extenders(m) > 0).length / 4,
    tThem / 7, theirs.length / 6, theirHand / 8, (theirHand - tThem) / 4, picked.length / 3, theirExposure / 12,
    topStealsMine, topNearPicked, (pos.stock?.length ?? 0) / 80,
    Math.max(-3, hint / 10), +(hint === 0),
    // with jokers only (so models for rules without them keep their inputs): my jokers, and jokers not yet seen
    ...(cfg.jokers ? [hand.filter(isJoker).length / 2, unseen(R.JOKER) / Math.max(1, cfg.jokers)] : []),
    // with more players: the next most dangerous opponent, and how soon the most dangerous one plays
    ...(n > 2 ? [tOf(second) / 7, pos.sides[second].length / 6, (pos.hands[second].length - tOf(second)) / 4,
      ...Array.from({ length: n - 2 }, (_, i) => +((danger - me + n) % n === i + 1))] : []),
  ];
}

// ---- The model: one hidden layer ----

const HIDDEN = 32;
const sigmoid = z => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));

function initModel(inputs, random = Math.random) {
  const g = n => (random() * 2 - 1) * Math.sqrt(3 / n);
  return { W1: Array.from({ length: HIDDEN }, () => Array.from({ length: inputs }, () => g(inputs))),
    b1: new Array(HIDDEN).fill(0), W2: Array.from({ length: HIDDEN }, () => g(HIDDEN)), b2: 0 };
}

function predict(m, x) {
  let z = m.b2;
  for (let j = 0; j < HIDDEN; j++) {
    let a = m.b1[j];
    const w = m.W1[j];
    for (let i = 0; i < x.length; i++) a += w[i] * x[i];
    z += m.W2[j] * Math.tanh(a);
  }
  return sigmoid(z);
}

// rows: [{ x, y }]; Adam on minibatches; returns the model and its log loss on `test`
function train(rows, test, { epochs = 6, batch = 256, rate = 0.003, model = null, random = Math.random } = {}) {
  const n = rows[0].x.length, m = model ?? initModel(n, random);
  const moments = [...m.W1, m.b1, m.W2].map(p => [p.map(() => 0), p.map(() => 0)]);
  let b2m = 0, b2v = 0, step = 0;
  const order = rows.map((_, i) => i);
  for (let e = 0; e < epochs; e++) {
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    for (let s = 0; s < order.length; s += batch) {
      const gW1 = m.W1.map(r => r.map(() => 0)), gb1 = new Array(HIDDEN).fill(0), gW2 = new Array(HIDDEN).fill(0);
      let gb2 = 0;
      const end = Math.min(order.length, s + batch);
      for (let k = s; k < end; k++) {
        const { x, y } = rows[order[k]], h = new Array(HIDDEN);
        let z = m.b2;
        for (let j = 0; j < HIDDEN; j++) {
          let a = m.b1[j];
          for (let i = 0; i < n; i++) a += m.W1[j][i] * x[i];
          h[j] = Math.tanh(a); z += m.W2[j] * h[j];
        }
        const err = sigmoid(z) - y;  // gradient of log loss
        gb2 += err;
        for (let j = 0; j < HIDDEN; j++) {
          gW2[j] += err * h[j];
          const d = err * m.W2[j] * (1 - h[j] * h[j]);
          gb1[j] += d;
          for (let i = 0; i < n; i++) gW1[j][i] += d * x[i];
        }
      }
      step++;
      const size = end - s, b1c = 1 - 0.9 ** step, b2c = 1 - 0.999 ** step;
      const update = (p, g, mo) => { for (let i = 0; i < p.length; i++) {
        const gi = g[i] / size; mo[0][i] = 0.9 * mo[0][i] + 0.1 * gi; mo[1][i] = 0.999 * mo[1][i] + 0.001 * gi * gi;
        p[i] -= rate * (mo[0][i] / b1c) / (Math.sqrt(mo[1][i] / b2c) + 1e-8);
      } };
      for (let j = 0; j < HIDDEN; j++) update(m.W1[j], gW1[j], moments[j]);
      update(m.b1, gb1, moments[HIDDEN]); update(m.W2, gW2, moments[HIDDEN + 1]);
      const g2 = gb2 / size; b2m = 0.9 * b2m + 0.1 * g2; b2v = 0.999 * b2v + 0.001 * g2 * g2;
      m.b2 -= rate * (b2m / b1c) / (Math.sqrt(b2v / b2c) + 1e-8);
    }
  }
  const loss = test.reduce((s, { x, y }) => { const p = Math.min(1 - 1e-7, Math.max(1e-7, predict(m, x))); return s - y * Math.log(p) - (1 - y) * Math.log(1 - p); }, 0) / test.length;  // (y may be a chance, not just 0 or 1)
  return { model: m, loss };
}

// ---- The player ----

const W = new Map();
// The features of the position each option leaves, with Advanced's rating of each option
function choiceFeatures(state, cfg, hand, options) {
  if (!W.has(cfg)) W.set(cfg, weightsFor(cfg));
  const me = state.turn, ctx = context(state, me, cfg, hand, W.get(cfg));
  const scores = options.map(o => optionScore(o, hand, ctx)), top = Math.max(...scores);
  return options.map((o, i) => features(after(state, me, hand, o), cfg, me, scores[i] - top));
}

// model: the learned model; base: the player whose draw choices it keeps (Advanced's). explore: the chance of a
// random choice instead (for learning); record(x): called with the features of the position each choice leaves.
function learned(cfg, model, { explore = 0, record = null, random = Math.random } = {}) {
  const base = smart(cfg);
  // learning: exploring and recording (not when only looking ahead at what it would do)
  const choose = (state, hand, taken, noPlay, learning) => {
    const me = state.turn, options = R.finishes(state, cfg, hand, taken, noPlay);
    if (!options.length) return { play: null, discard: null };
    const out = options.find(o => {
      const left = hand.length - (o.play ? o.play.cards.length : 0) - (o.discard === null ? 0 : 1);
      return left === 0 && R.canGoOutWith(o.play, cfg, state.sides[me].length);
    });
    if (out) return out;
    const xs = choiceFeatures(state, cfg, hand, options);
    let best = 0;
    if (learning && explore && random() < explore) best = Math.floor(random() * options.length);
    else for (let i = 1, v0 = predict(model, xs[0]); i < options.length; i++) { const v = predict(model, xs[i]); if (v > v0) { v0 = v; best = i; } }
    if (learning && record) record(xs[best]);
    return options[best];
  };
  return {
    // Advanced's rule for taking the discard, but not a card it would throw straight back (by its own choice)
    source(state, hand, need) {
      return base.wantsDiscard(state, hand) && !throwsBack(state, cfg, hand, (s, h, t, np) => choose(s, h, t, np, false))
        ? 'discard' : 'stock';
    },
    keep: base.keep,
    decide: (state, cfg2, hand, taken, noPlay = false) => choose(state, hand, taken, noPlay, true),
  };
}

module.exports = { learned, features, choiceFeatures, after, predict, train, initModel };
