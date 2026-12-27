// A smarter rule-of-thumb player. Like greedy.js it decides from what a player can see: its own hand, the melds on
// the table, the discard pile and which cards the opponent took from it (state.picked). It never looks at the
// opponent's hand or the stock.
//
// What it knows that greedy doesn't:
// - Blocking: a card is only worth keeping for a set or a run that could still be laid down.
// - Stealing: cards that would extend an opponent's meld are worth keeping, more so in pairs (enough to steal).
// - Danger: a discard that would extend one of its own melds helps the opponent steal it; one that fits cards the
//   opponent picked up from the pile helps them meld.
// - Exposure: a meld that many unseen cards could extend is easy to steal, so it prefers safer melds.
// Weights (WEIGHTS) were tuned against the plain rule of thumb (no discard after a meld, 2-card steals, hand 8): it
// wins about 78% of games. One-card steals use ONE_CARD on top.

const R = require('./rules.js');
const { rankOf, suitOf, isJoker, key } = R;

const WEIGHTS = {
  set: 4, run1: 4, run2: 1.5,           // keeping a card for a set or a run (per partner, up to two)
  steal: 2, stealReady: 6,              // keeping a card that extends an opponent's meld; and a pair that can steal now
  danger: 0,                            // discarding a card that extends my own meld (0: holding such cards back
                                        // clogs the hand, and lost 25 points against the plain rule of thumb)
  dangerLate: 12,                       // the same, when going out takes a steal and the opponent holds 1-2 cards
  pickedNear: 3,                        // discarding a card that fits cards the opponent picked up from the pile
  theirDiscards: 0,                     // (experiment) discarding a rank the opponent threw away themselves is safer
  exposure: 1,                          // per unseen card that could extend a meld I lay down
  takeAt: 3,                            // take the discard when keeping it is worth at least this
  stealBonus: 8, meldBonus: 4,          // preferring a play over a plain discard
  needBonus: 0,
  stallBonus: 0, patience: 40,         // see optionScore: breaking a standoff in a long game
  leadBonus: 0,                         // a play that leaves me with the melds I need to go out, level or ahead in the race                         // a meld or steal while I still lack the melds I need to go out (meldsToGoOut)
  behind: 1,                            // how much to worry about a play being stolen when an opponent is ahead of me
                                        // (needs fewer cards to go out): 1 as usual, less to take more risks
  joker: 14,                            // keeping a joker (wild)
  ...(typeof process !== 'undefined' && process.env && process.env.SMART_W ? JSON.parse(process.env.SMART_W) : {}),
};

// With one-card steals a single card takes a meld, so (tuned on the rules being played now: 7 cards, no blocking,
// steal 1+):
// - don't discard a card that extends one of my melds (it hands the opponent that meld)
// - lay down melds few unseen cards can extend, and prefer stealing to laying down a meld of my own
//   (these first four: 64-65% against the weights above, about 73% against the plain rule of thumb)
// - then, from the strategy questions (habits.js): take a discard only for a set or a steal, discard ranks the
//   opponent threw away, and prefer sets to runs (60.6% ±1.2 against the four above alone, in duplicate matches, and
//   79.5% against the plain rule of thumb). Being more careful still about stealable melds (exposure 4 or 5) is no
//   stronger against this player, weaker against the rule of thumb, and makes games between equal players far longer
//   (102-109 turns, against 78).
//   Then, with 2 melds needed to go out: a standoff breaker. Cautious players all hold melds back (laying one down
//   feeds the others' steals), and 13% of 3-player games between them never finished. Laying down sooner always lost
//   to the cautious player (a bonus for needed melds, for an advantage in the race, or for less caution when behind),
//   but a bonus that grows once a game drags on doesn't: after 50 rounds, +8 per 10 rounds, stuck 3-player games
//   0.1%, as strong as without it (34.2% alone against two players without it, 49.7% in 2-player duplicate matches).
const ONE_CARD = { danger: 3, exposure: 3, stealBonus: 16, meldBonus: 2, takeAt: 6, theirDiscards: 2, set: 6, run1: 3, run2: 1,
  stallBonus: 8, patience: 50 };

// Rank positions a card can take in a run: an ace is low (1) and, if aces are high too, 14
const positions = (card, cfg) => rankOf(card) === 1 && cfg.ace !== 'low' ? [1, 14] : [rankOf(card)];

// How a card would extend meld m: 1 if directly (same rank for a set, next to an end for a run), 2 if it's one away
// from an end (needs a card in between), 0 if not at all
function extendsBy(card, m, cfg) {
  if (isJoker(card)) return cfg.jokerSteal !== false ? 1 : 0;
  if (m.type === 'set') return rankOf(card) === m.rank && !(cfg.setDistinct && m.cards.some(c => suitOf(c) === suitOf(card))) ? 1 : 0;
  if (suitOf(card) !== m.suit) return 0;
  let best = 0;
  for (const p of positions(card, cfg)) {
    if (p === m.low - 1 || p === m.high + 1) return 1;
    if (p === m.low - 2 || p === m.high + 2) best = 2;
  }
  return best;
}

function context(state, me, cfg, hand, W = WEIGHTS) {
  const seen = new Array(53).fill(0);  // by key(): the 52 cards, and jokers
  for (const c of hand) seen[key(c)]++;
  for (const side of state.sides) for (const m of side) for (const c of m.cards) seen[key(c)]++;
  for (const c of state.discard) seen[key(c)]++;
  return {
    me, cfg, state, W,
    unseen: c => Math.max(0, (isJoker(c) ? cfg.jokers ?? 0 : cfg.decks) - seen[key(c)]),
    setOpen: r => !R.blocked({ type: 'set', rank: r, cards: [] }, state, me, cfg),
    // a run through rank r in suit s could still be laid: some 3-card run containing it isn't blocked
    runOpen: (s, r) => [r - 2, r - 1, r].some(low => low >= 1 && low + 2 <= 14
      && !R.blocked({ type: 'run', suit: s, low, high: low + 2, cards: [] }, state, me, cfg)),
    // (with more players: every opponent's melds I may steal, and every opponent's pick-ups and discards)
    theirs: R.victims(state, me, cfg).flatMap(v => state.sides[v]), mine: state.sides[me],
    opponents: state.hands.map((_, p) => p).filter(p => p !== me),
    picked: state.picked ? state.hands.flatMap((_, p) => p === me ? [] : [...state.picked[p]]) : [],
  };
}

// What keeping `card` is worth, alongside the `others` in hand
function keepValue(card, others, ctx) {
  const { cfg } = ctx, r = rankOf(card), s = suitOf(card);
  if (isJoker(card)) return ctx.W.joker;
  const wild = others.filter(isJoker).length;  // a joker can stand in for one missing partner
  let v = 0;
  if (ctx.setOpen(r)) {
    const partners = others.filter(c => rankOf(c) === r && !(cfg.setDistinct && suitOf(c) === s));
    const n = cfg.setDistinct ? new Set(partners.map(suitOf)).size : partners.length;
    v += ctx.W.set * Math.min(2, n + (n && wild ? 1 : 0));
  }
  if (ctx.runOpen(s, r)) {
    const near = new Map();  // distinct ranks next to or one away from the card, in its suit
    for (const c of others) {
      if (suitOf(c) !== s || rankOf(c) === r) continue;
      let d = 99;
      for (const p of positions(card, cfg)) for (const q of positions(c, cfg)) d = Math.min(d, Math.abs(p - q));
      if (d <= 2 && !(near.get(rankOf(c)) <= d)) near.set(rankOf(c), d);
    }
    const ds = [...near.values()].sort((a, b) => a - b).slice(0, 2);
    for (const d of ds) v += d === 1 ? ctx.W.run1 : ctx.W.run2;
  }
  if (cfg.stealMin > 0) for (const m of ctx.theirs) {
    const e = extendsBy(card, m, cfg);
    if (!e) continue;
    const partners = others.filter(c => extendsBy(c, m, cfg)).length;
    v += partners + 1 >= cfg.stealMin ? ctx.W.stealReady : ctx.W.steal / e;
  }
  return v;
}

// How much discarding `card` would help the opponent
function danger(card, ctx) {
  const { cfg } = ctx;
  let v = 0;
  // When going out takes a steal and the opponent is down to a card or two, a discard that fits one of my melds may be
  // exactly what they're waiting for
  const late = cfg.goOut !== 'any' && ctx.opponents.some(p => ctx.state.hands[p].length <= 2);
  if (cfg.stealMin > 0) for (const m of ctx.mine) if (extendsBy(card, m, cfg) === 1) v += late ? ctx.W.dangerLate : ctx.W.danger;
  if (ctx.W.theirDiscards) for (const p of ctx.opponents) for (const c of ctx.state.thrown?.[p] ?? []) if (c < 52 && c % 13 === rankOf(card) - 1) v -= ctx.W.theirDiscards;
  for (const c of ctx.picked) {
    if (rankOf(c) === rankOf(card)) v += ctx.W.pickedNear;
    else if (suitOf(c) === suitOf(card) && Math.abs(rankOf(c) - rankOf(card)) <= 2) v += ctx.W.pickedNear;
  }
  return v;
}

// Unseen cards that could extend a meld (how easily it could be stolen)
function exposure(m, ctx) {
  if (!ctx.cfg.stealMin) return 0;
  let n = 0;
  if (ctx.cfg.jokers && ctx.cfg.jokerSteal !== false) n += ctx.unseen(R.JOKER);  // a joker could steal it too
  if (m.type === 'set') {
    for (let s = 0; s < 4; s++) if (!(ctx.cfg.setDistinct && m.cards.some(c => suitOf(c) === s))) n += ctx.unseen(s * 13 + m.rank - 1);
    return n;
  }
  for (const p of [m.low - 1, m.high + 1]) if (p >= 1 && p <= 14) n += ctx.unseen(m.suit * 13 + (p === 14 ? 1 : p) - 1);
  return n;
}

const discardScore = (card, rest, ctx) => keepValue(card, rest.filter(c => c !== card), ctx) + danger(card, ctx);

function decide(state, cfg, hand, taken, noPlay = false, W = WEIGHTS) {
  const me = state.turn, ctx = context(state, me, cfg, hand, W);
  const options = R.finishes(state, cfg, hand, taken, noPlay);
  const goesOut = o => {
    const left = hand.length - (o.play ? o.play.cards.length : 0) - (o.discard === null ? 0 : 1);
    return left === 0 && R.canGoOutWith(o.play, cfg, state.sides[me].length);
  };
  if (!options.length) return { play: null, discard: null };  // nothing allowed (only cards taken this turn): pass
  const out = options.find(goesOut);
  if (out) return out;
  let best = null, bestScore = -Infinity;
  for (const o of options) {
    const score = optionScore(o, hand, ctx);
    if (score > bestScore) { bestScore = score; best = o; }
  }
  return best;
}

// How the smarter rule of thumb rates one way of finishing the turn (higher is better)
function optionScore(o, hand, ctx) {
  const rest = o.play ? hand.filter(c => !o.play.cards.includes(c)) : hand;
  let score = 0;
  if (o.play) {
    score += o.play.kind === 'steal' ? ctx.W.stealBonus : ctx.W.meldBonus;
    const ahead = ctx.W.behind !== 1 && ctx.opponents.some(p => R.target(ctx.state, p, ctx.cfg) < R.target(ctx.state, ctx.me, ctx.cfg));
    score -= ctx.W.exposure * exposure(o.play.meld, ctx) * (ahead ? ctx.W.behind : 1);
    if (ctx.mine.length < (ctx.cfg.meldsToGoOut ?? 0)) score += ctx.W.needBonus;
    // breaking a standoff: once the game has gone on longer than `patience` rounds, laying down gets more attractive
    // each round (stallBonus per 10 rounds)
    if (ctx.W.stallBonus) score += ctx.W.stallBonus * Math.max(0, ctx.state.turns / ctx.state.hands.length - ctx.W.patience) / 10;
    // an advantage: after this play I have the melds I need to go out, and I'm at least level in the race (no
    // opponent needs fewer cards to go out than I will)
    if (ctx.W.leadBonus && ctx.mine.length + 1 >= (ctx.cfg.meldsToGoOut ?? 0)) {
      const mineAfter = R.target({ sides: ctx.state.sides.map((side, p) => p === ctx.me ? [...side, null] : side) }, ctx.me, ctx.cfg);
      if (ctx.opponents.every(p => R.target(ctx.state, p, ctx.cfg) >= mineAfter)) score += ctx.W.leadBonus;
    }
  }
  if (o.discard !== null && o.discard !== undefined) score -= discardScore(o.discard, rest, ctx);
  return score;
}

// Would taking the top discard just mean throwing it straight back? That is a pass: it changes nothing and looks odd,
// so the computer draws from the stock instead. Only for the card that completes the draw (the discard comes next).
// decideWith(state, hand, taken, noPlay) is the player's own choice of how to finish the turn.
function throwsBack(state, cfg, hand, decideWith) {
  const top = state.discard[state.discard.length - 1], me = state.turn;
  if (top === undefined || hand.length !== R.target(state, me, cfg)) return false;
  const s = { ...state, discard: state.discard.slice(0, -1) }, held = [...hand, top], taken = new Set([top]);
  const choice = decideWith(s, held, taken, false);
  if (choice.discard === top) return true;  // (also going out by discarding it: a card from the stock does that as well)
  if (!choice.play) return false;
  // a steal with one card leaves one card over the new target, discarded straight away
  if (choice.play.kind !== 'steal') return false;
  const sides = s.sides.map(side => side.filter(m => m !== choice.play.from));
  sides[me] = [...sides[me], choice.play.meld];
  const after = { ...s, sides }, rest = held.filter(c => !choice.play.cards.includes(c));
  if (rest.length <= R.target(after, me, cfg)) return false;
  return decideWith(after, rest, taken, true).discard === top;
}

// The player for one set of rules: { source, keep, decide }, called like greedy's
function smart(cfg, overrides = {}) {
  const W = weightsFor(cfg, overrides);
  // the top discard is worth taking: keeping it is worth at least takeAt
  const wantsDiscard = (state, hand) => {
    const top = state.discard[state.discard.length - 1];
    return top !== undefined && keepValue(top, hand, context(state, state.turn, cfg, hand, W)) >= W.takeAt;
  };
  return {
    wantsDiscard,
    source(state, hand) {
      return wantsDiscard(state, hand) && !throwsBack(state, cfg, hand, (s, h, t, np) => decide(s, cfg, h, t, np, W)) ? 'discard' : 'stock';
    },
    keep(state, hand, cards) {
      const ctx = context(state, state.turn, cfg, hand, W);
      return cards.reduce((a, b) => keepValue(b, hand, ctx) > keepValue(a, hand, ctx) ? b : a);
    },
    decide: (state, cfg2, hand, taken, noPlay) => decide(state, cfg, hand, taken, noPlay, W),
  };
}

// The weights a player uses under these rules
const weightsFor = (cfg, overrides = {}) => ({ ...WEIGHTS, ...(cfg.stealMin === 1 ? ONE_CARD : {}), ...overrides });

module.exports = { smart, throwsBack, keepValue, danger, exposure, extendsBy, context, optionScore, weightsFor, WEIGHTS };
