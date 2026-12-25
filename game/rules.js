// Rum-Runner: a rummy race. Every rule choice is a setting in a
// config, so rule variants can be simulated (in the research project behind the rules).
//
// Cards are numbered 0-103: two 52-card decks, so the two copies of each card are different numbers.
// rank 1-13 (Ace to King), suit 0-3. Jokers (cfg.jokers of them, wild) are 104 and up, with rank 0 and suit 4.
//
// A turn: draw one card at a time, each from the stock or the discard pile, until the hand holds target + 1 cards;
// then optionally lay down one meld or steal one of the opponent's melds; then discard. Empty hand: you win.
// target = clamp(handMax - your melds on the table, handMin, handMax).

const BASE = {
  decks: 2,
  handMax: 7, handMin: 3,
  stealMin: 3,             // cards you must add to steal a meld (0 = no stealing)
  stealExact: false,       // add exactly stealMin, rather than at least
  blockScope: 'table',     // 'table': no two melds anywhere may match; 'own': only on your own side; 'none'
  blockRun: 'suit',        // runs match when: 'suit' (same suit), 'overlap' (same suit, ranks overlap), 'ends' (same
                           // suit and same first or last card), 'start' (same first rank, any suit), 'none'; or
                           // 'lead': no two melds at all start with the same rank (a set's rank, a run's lowest card)
  blockSet: 'rank',        // sets match when: 'rank' (same rank), 'none'
  blockSteals: false,      // a stolen meld must also obey blocking on its new side
  goOut: 'any',            // 'any' play, 'add' only by adding to a meld already on the table, 'steal' only by stealing
  addOwn: 0,               // 0: you can't add to your own melds; n: you may add n or more cards (as the turn's play)
  addOwnToGoOut: false,    // you may add your last cards (stealMin or more) to your own meld, but only to go out
  meldsToGoOut: 0,         // melds a player must already have in front of them to go out
  noStealBack: false,      // a meld stolen from you can't be stolen back on your very next turn
  multiPlay: false,        // with no discard after a play: any number of melds and steals in a turn, then draw up
  jokers: 0,               // wild cards added to the decks: each stands for any card; a meld needs 2 real cards
  jokerSteal: true,        // jokers may be used in a steal (false: only in your own new melds)
  flipWhenEmpty: false,    // when a turn leaves the discard pile empty, turn the top card of the stock face up onto it
  discardTaken: false,     // a card taken from the discard pile may be discarded the same turn (so a player can pass)
  meldOnReshuffle: false,  // when the stock runs out, before reshuffling, each player (in seat order from the one
                           // drawing) lays down one meld if they hold one (not their whole hand)
  players: 2,              // players, who take turns in seat order
  stealFrom: 'any',        // with 3 or more players, whose melds you may steal: 'any' opponent's, or only the 'next'
                           // player's (who plays after you) or the 'prev' player's (who played before you)
  ace: 'both',             // 'low', 'both' (high or low, no wrap-around), 'wrap'
  setDistinct: false,      // sets must have different suits
  refill: 'either',        // 'either' pile for each card, or 'stock' only
  drawAfterPlay: false,    // after a meld or steal that doesn't go out, draw back up to target + 1 at once (then discard)
  noDiscardAfterPlay: false, // after a meld or steal: no discard, just draw up to the (new) target (or, after a
                             // one-card steal, discard down to it)
  lastCardOut: true,       // (with noDiscardAfterPlay) a play that leaves one card goes out by discarding it; if false,
                           // only a play that uses every card goes out
  meldMin: 3,              // fewest cards in a new meld
  stockLook: 1,            // drawing from the stock: look at this many cards, keep one, the rest go to the bottom
  dealSize: null,          // cards dealt (default handMax)
  maxTurns: 400,
};

const JOKER = 104;  // the first joker (after two decks)
const isJoker = c => c >= JOKER;
const rankOf = c => c >= JOKER ? 0 : c % 13 + 1;
const suitOf = c => c >= JOKER ? 4 : Math.floor(c / 13) % 4;
const key = c => c >= JOKER ? 52 : c % 52;  // the card, whichever deck it came from (all jokers alike)
const RANKS = 'A23456789TJQK', SUITS = '♠♥♦♣';
const name = c => c >= JOKER ? 'Jk' : RANKS[rankOf(c) - 1] + SUITS[suitOf(c)];

// ---- Melds ----

// The values a run's ranks take: aces can be 1 or 14 (no wrap), only 1, or wrap round (K-A-2).
// Returns { suit, low, high } (positions, with ace as 1 or 14; for wrap, low may exceed 13 in effect) or null.
function asRun(cards, cfg) {
  if (cards.length < (cfg.meldMin ?? 3)) return null;
  if (cards.some(isJoker)) return asWildRun(cards, cfg);
  const suit = suitOf(cards[0]);
  if (cards.some(c => suitOf(c) !== suit)) return null;
  const ranks = cards.map(rankOf).sort((a, b) => a - b);
  for (let i = 1; i < ranks.length; i++) if (ranks[i] === ranks[i - 1]) return null;  // one of each rank
  const n = ranks.length;
  const consecutive = rs => rs[rs.length - 1] - rs[0] === rs.length - 1;
  if (consecutive(ranks)) return { suit, low: ranks[0], high: ranks[n - 1] };
  if (cfg.ace !== 'low' && ranks[0] === 1) {
    const high = [...ranks.slice(1), 14];
    if (consecutive(high)) return { suit, low: high[0], high: 14 };
  }
  if (cfg.ace === 'wrap' && n < 13) {
    // a run that wraps from K to A: rotate at the gap
    for (let i = 1; i < n; i++) if (ranks[i] - ranks[i - 1] > 1) {
      const rotated = [...ranks.slice(i), ...ranks.slice(0, i).map(r => r + 13)];
      if (consecutive(rotated)) return { suit, low: rotated[0], high: rotated[n - 1] };
      break;
    }
  }
  return null;
}

// A run with jokers: the real cards (at least two, one suit, different ranks) fix where it is; jokers fill the gaps,
// and any left over extend it upwards, then downwards
function asWildRun(cards, cfg) {
  const real = cards.filter(c => !isJoker(c)), wild = cards.length - real.length;
  if (real.length < 2) return null;
  const suit = suitOf(real[0]);
  if (real.some(c => suitOf(c) !== suit)) return null;
  const top = cfg.ace === 'low' ? 13 : 14;
  const tries = [real.map(rankOf)];
  if (cfg.ace !== 'low' && real.some(c => rankOf(c) === 1)) tries.push(real.map(c => rankOf(c) === 1 ? 14 : rankOf(c)));
  for (const ranks of tries) {
    ranks.sort((a, b) => a - b);
    if (ranks.some((r, i) => i && r === ranks[i - 1])) continue;
    let low = ranks[0], high = ranks[ranks.length - 1];
    let spare = wild - (high - low + 1 - ranks.length);
    if (spare < 0) continue;
    while (spare > 0 && high < top) { high++; spare--; }
    while (spare > 0 && low > 1) { low--; spare--; }
    if (spare === 0) return { suit, low, high };
  }
  return null;
}

function asSet(cards, cfg) {
  if (cards.length < (cfg.meldMin ?? 3)) return null;
  if (cards.some(isJoker)) {
    const real = cards.filter(c => !isJoker(c));
    if (real.length < 2 || real.some(c => rankOf(c) !== rankOf(real[0]))) return null;
    if (cfg.setDistinct && (new Set(real.map(suitOf)).size !== real.length || cards.length > 4)) return null;
    return { rank: rankOf(real[0]) };
  }
  const rank = rankOf(cards[0]);
  if (cards.some(c => rankOf(c) !== rank)) return null;
  if (cfg.setDistinct && new Set(cards.map(suitOf)).size !== cards.length) return null;
  return { rank };
}

// A meld from cards, or null: { type, cards, suit/low/high or rank }
function makeMeld(cards, cfg) {
  const run = asRun(cards, cfg);
  if (run) return { type: 'run', cards, ...run };
  const set = asSet(cards, cfg);
  if (set) return { type: 'set', cards, ...set };
  return null;
}

// Do two melds "match" under the blocking rule?
function matches(a, b, cfg) {
  // 'lead': no two melds may start with the same rank (a set's rank, a run's lowest card), whatever their kind or suit
  if (cfg.blockRun === 'lead') return (a.type === 'set' ? a.rank : a.low) === (b.type === 'set' ? b.rank : b.low);
  if (a.type !== b.type) return false;
  if (a.type === 'run' && cfg.blockRun === 'start') return a.low === b.low;  // runs starting with the same rank, any suit
  if (a.type === 'set') return cfg.blockSet === 'rank' && a.rank === b.rank;
  if (a.suit !== b.suit) return false;
  switch (cfg.blockRun) {
    case 'suit': return true;
    case 'overlap': return a.low <= b.high && b.low <= a.high;
    case 'ends': return a.low === b.low || a.high === b.high;
    default: return false;
  }
}

// Melds a new meld for `player` must not match
function blockers(state, player, cfg, except = null) {
  if (cfg.blockScope === 'none') return [];
  const sides = cfg.blockScope === 'own' ? [state.sides[player]] : state.sides;
  return sides.flat().filter(m => m !== except);
}
const blocked = (meld, state, player, cfg, except) => blockers(state, player, cfg, except).some(m => matches(meld, m, cfg));

// ---- The state ----

const playerCount = state => state.hands.length;
const nextPlayer = (state, p = state.turn) => (p + 1) % playerCount(state);
// The players whose melds `me` may steal (in seat order after me)
function victims(state, me, cfg) {
  const n = playerCount(state);
  if (n === 2 || cfg.stealFrom === 'next') return [(me + 1) % n];
  if (cfg.stealFrom === 'prev') return [(me + n - 1) % n];
  return Array.from({ length: n - 1 }, (_, i) => (me + 1 + i) % n);
}
// Moves a stolen meld from its owner's side to `me`'s, changed by the cards added
function moveStolen(state, me, play) {
  const owner = state.sides.findIndex(side => side.includes(play.from));
  state.sides[owner].splice(state.sides[owner].indexOf(play.from), 1);
  state.sides[me].push(play.meld);
  return owner;
}

const target = (state, player, cfg) =>
  Math.max(cfg.handMin, Math.min(cfg.handMax, cfg.handMax - state.sides[player].length));

function shuffle(cards, random) {
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

function newGame(cfg, random = Math.random) {
  const deck = shuffle(Array.from({ length: 52 * cfg.decks + (cfg.jokers ?? 0) }, (_, i) => i), random);
  const deal = cfg.dealSize ?? cfg.handMax;
  const n = cfg.players ?? 2, each = () => Array.from({ length: n }, () => []);
  const hands = Array.from({ length: n }, () => deck.splice(0, deal));
  return { hands, sides: each(), stock: deck, discard: [deck.pop()], turn: 0, turns: 0, winner: null,
    thrown: each().map(() => new Set()), picked: each().map(() => new Set()) };  // picked: cards each took from the pile (public)
}

// ---- Plays ----

// Subsets of `items` with at least `min` members (for small lists), skipping ones that repeat an earlier subset's
// key (identical cards from the two decks)
function subsets(items, min, key = x => x) {
  const out = [], seen = new Set();
  for (let pick = 1; pick < 1 << items.length; pick++) {
    const chosen = items.filter((_, i) => pick & (1 << i));
    if (chosen.length < min) continue;
    const k = chosen.map(key).sort().join();
    if (!seen.has(k)) { seen.add(k); out.push(chosen); }
  }
  return out;
}

// For runs: one card of each rank in each suit, and every stretch of consecutive ranks of length >= min
function stretches(hand, suit, cfg, min = 3) {
  const byRank = new Map();
  for (const c of hand) if (suitOf(c) === suit && !byRank.has(rankOf(c))) byRank.set(rankOf(c), c);
  const at = r => byRank.get(r > 13 ? r - 13 : r);
  const top = cfg.ace === 'both' ? 14 : cfg.ace === 'wrap' ? 26 : 13;
  const out = [];
  for (let low = 1; low <= 13; low++) {
    if (at(low) === undefined) continue;  // (card 0, the ace of spades, is a real card)
    const cards = [];
    for (let r = low; r <= top && r - low < 13 && at(r) !== undefined; r++) {
      cards.push(at(r));
      if (cards.length >= min) out.push([...cards]);
    }
  }
  return out;
}

// Every legal play for the player to move with this hand: { kind: 'meld' | 'steal' | 'add', cards, meld, from }
function plays(state, cfg, hand = state.hands[state.turn]) {
  const me = state.turn, out = [];
  const jokers = hand.filter(isJoker);
  if (jokers.length) { hand = hand.filter(c => !isJoker(c)); wildMelds(state, cfg, hand, jokers, out); }
  // New melds
  const byRank = new Map();
  for (const c of hand) byRank.set(rankOf(c), [...(byRank.get(rankOf(c)) ?? []), c]);
  for (const cards of byRank.values()) {
    if (cards.length < (cfg.meldMin ?? 3)) continue;
    for (const s of subsets(cards.slice(0, 10), cfg.meldMin ?? 3, key)) {
      const meld = makeMeld(s, cfg);
      if (meld && !blocked(meld, state, me, cfg)) out.push({ kind: 'meld', cards: s, meld });
    }
  }
  for (let suit = 0; suit < 4; suit++) for (const cards of stretches(hand, suit, cfg, cfg.meldMin ?? 3)) {
    const meld = makeMeld(cards, cfg);
    if (meld && !blocked(meld, state, me, cfg)) out.push({ kind: 'meld', cards, meld });
  }
  // Adding to a meld: stealing the opponent's, or adding to your own
  const extend = (m, min, exact, kind, from) => {
    const fits = m.type === 'set'
      ? subsets(hand.filter(c => rankOf(c) === m.rank).slice(0, 10), min, key)
      : runExtensions(m, hand, min, cfg);
    for (const cards of fits) {
      if (exact && cards.length !== min) continue;
      const meld = makeMeld([...m.cards, ...cards], cfg);
      if (!meld) continue;
      if (kind === 'steal' && cfg.blockSteals && blocked(meld, state, me, cfg, m)) continue;
      out.push({ kind, cards, meld, from });
    }
    // with jokers too (and, for a steal, only if jokers may steal)
    if (jokers.length && (kind !== 'steal' || cfg.jokerSteal !== false)) for (const cards of wildExtensions(m, hand, jokers, min, cfg)) {
      if (exact && cards.length !== min) continue;
      const meld = makeMeld([...m.cards, ...cards], cfg);
      if (!meld) continue;
      if (kind === 'steal' && cfg.blockSteals && blocked(meld, state, me, cfg, m)) continue;
      out.push({ kind, cards, meld, from });
    }
  };
  const justStolen = cfg.noStealBack && state.stolen && state.stolen.turn === state.turns - 1 ? state.stolen.meld : null;
  if (cfg.stealMin > 0) for (const v of victims(state, me, cfg)) state.sides[v].forEach(m => m !== justStolen && extend(m, cfg.stealMin, cfg.stealExact, 'steal', m));
  if (cfg.addOwn > 0) state.sides[me].forEach(m => extend(m, cfg.addOwn, false, 'add', m));
  else if (cfg.addOwnToGoOut && hand.length + jokers.length >= Math.max(1, cfg.stealMin) && hand.length + jokers.length <= 6) {
    state.sides[me].forEach(m => extend(m, hand.length + jokers.length, true, 'add', m));  // all the cards, so it goes out
  }
  return out;
}

// New melds that use jokers (`hand` without its jokers): sets of 2 or more real cards of a rank, and runs whose
// real cards (2 or more) sit in a stretch of one suit with the gaps filled by jokers
function wildMelds(state, cfg, hand, jokers, out) {
  const me = state.turn, min = cfg.meldMin ?? 3, seen = new Set();
  const add = cards => {
    const k = cards.map(key).sort().join();
    if (seen.has(k)) return;
    seen.add(k);
    const meld = makeMeld(cards, cfg);
    if (meld && !blocked(meld, state, me, cfg)) out.push({ kind: 'meld', cards, meld });
  };
  const byRank = new Map();
  for (const c of hand) byRank.set(rankOf(c), [...(byRank.get(rankOf(c)) ?? []), c]);
  for (const cards of byRank.values()) for (let j = 1; j <= jokers.length; j++)
    for (const s of subsets(cards.slice(0, 8), Math.max(2, min - j), key)) add([...s, ...jokers.slice(0, j)]);
  const top = cfg.ace === 'low' ? 13 : 14;
  for (let suit = 0; suit < 4; suit++) {
    const at = new Map();
    for (const c of hand) if (suitOf(c) === suit && !at.has(rankOf(c))) at.set(rankOf(c), c);
    if (cfg.ace !== 'low' && at.has(1)) at.set(14, at.get(1));
    for (let low = 1; low <= top; low++) {
      const real = [];
      for (let high = low; high <= top && high - low < 13; high++) {
        if (at.has(high)) real.push(at.get(high));
        const gaps = high - low + 1 - real.length;
        if (gaps > jokers.length) break;
        // real cards at both ends; jokers fill the gaps, and any more extend it
        if (real.length >= 2 && at.has(low) && at.has(high))
          for (let j = Math.max(1, gaps); j <= jokers.length; j++) if (high - low + 1 + j - gaps >= min) add([...real, ...jokers.slice(0, j)]);
      }
    }
  }
}

// Cards that extend meld m using at least one joker: for a set, real cards of its rank and jokers; for a run, a stretch
// below and above it with the gaps filled by jokers
function wildExtensions(m, hand, jokers, min, cfg) {
  const out = [];
  if (m.type === 'set') {
    const same = hand.filter(c => rankOf(c) === m.rank).slice(0, 6);
    for (let j = 1; j <= jokers.length; j++) for (const s of [[], ...subsets(same, 1, key)])
      if (s.length + j >= min) out.push([...s, ...jokers.slice(0, j)]);
    return out;
  }
  const top = cfg.ace === 'low' ? 13 : 14;
  const at = new Map();
  for (const c of hand) if (suitOf(c) === m.suit && !at.has(rankOf(c))) at.set(rankOf(c), c);
  if (cfg.ace !== 'low' && at.has(1)) at.set(14, at.get(1));
  for (let below = 0; below < m.low; below++) for (let above = 0; m.high + above <= top; above++) {
    const n = below + above;
    if (m.high - m.low + 1 + n > 14) break;
    if (n < min || n === 0) continue;
    const real = [];
    for (let r = m.low - below; r < m.low; r++) if (at.has(r)) real.push(at.get(r));
    for (let r = m.high + 1; r <= m.high + above; r++) if (at.has(r)) real.push(at.get(r));
    const gaps = n - real.length;
    if (gaps >= 1 && gaps <= jokers.length) out.push([...real, ...jokers.slice(0, gaps)]);
  }
  const seen = new Set();  // the same cards can extend it in different places: once is enough
  return out.filter(cards => { const k = cards.map(key).sort().join(); return !seen.has(k) && seen.add(k); });
}

// Cards from `hand` that extend run `m` at either end, at least `min` of them
function runExtensions(m, hand, min, cfg) {
  const byRank = new Map();
  for (const c of hand) if (suitOf(c) === m.suit && !byRank.has(rankOf(c))) byRank.set(rankOf(c), c);
  const at = r => {
    if (cfg.ace === 'wrap') return byRank.get(((r - 1) % 13 + 13) % 13 + 1);
    if (r === 14 && cfg.ace === 'both') return byRank.get(1);
    return r >= 1 && r <= 13 ? byRank.get(r) : undefined;
  };
  const below = [], above = [];
  for (let r = m.low - 1; at(r) !== undefined && m.high - r < 13; r--) below.push(at(r));
  for (let r = m.high + 1; at(r) !== undefined && r - m.low < 13; r++) above.push(at(r));
  const out = [];
  for (let i = 0; i <= below.length; i++) for (let j = 0; j <= above.length; j++) {
    if (i + j >= min) out.push([...below.slice(0, i), ...above.slice(0, j)]);
  }
  return out;
}

// Does this play (with the hand it leaves) let the player go out, under the go-out rule? `melds`: how many melds the
// player has in front of them before the play (cfg.meldsToGoOut)
function canGoOutWith(play, cfg, melds = Infinity) {
  if (!play) return false;
  if (melds < (cfg.meldsToGoOut ?? 0)) return false;
  if (cfg.goOut === 'add') return play.kind === 'steal' || play.kind === 'add';
  if (cfg.goOut === 'steal') return play.kind === 'steal';
  return true;
}

// ---- A turn ----

// Draws: `sources` is a function (state, cardsStillToDraw) -> 'stock' | 'discard', called once per card.
// Then `decide(state, hand, takenFromDiscard)` -> { play (or null), discard (card or null) }.
// Makes sure state.stock has a card to draw, if any is left. With split stocks (state.stocks, used by duplicate
// matches so each seat draws its own cards), a player draws from their own half, then from the other half, and after
// that from the discard pile reshuffled, shared as usual.
function readyStock(state, random, onReshuffle = null) {
  if (state.stock.length) return true;
  if (state.stocks) {
    const other = state.stocks.find(s => s.length);
    if (other) { state.stock = other; return true; }
    state.stocks = null;
  }
  if (state.discard.length <= 1) return false;  // nothing left to draw
  if (onReshuffle) onReshuffle();
  state.stock = shuffle(state.discard.splice(0, state.discard.length - 1), random);
  return true;
}

// The stock has run out (cfg.meldOnReshuffle): each player, in seat order from `me`, lays down one meld they hold,
// not their whole hand. state.forcedChoice(state, player, hand, options) picks it (default: the smallest).
// Returns `me`'s hand (which the turn holds separately while drawing).
function forcedMelds(state, cfg, me, myHand) {
  const n = state.hands.length;
  for (let i = 0; i < n; i++) {
    const p = (me + i) % n, hand = p === me ? myHand : state.hands[p];
    const options = plays({ ...state, turn: p }, cfg, hand).filter(o => o.kind === 'meld' && o.cards.length < hand.length);
    if (!options.length) continue;
    const o = state.forcedChoice?.(state, p, hand, options) ?? options.reduce((a, b) => b.cards.length < a.cards.length ? b : a);
    state.sides[p].push(o.meld);
    const rest = hand.filter(c => !o.cards.includes(c));
    if (p === me) myHand = rest; else state.hands[p] = rest;
    state.forced = (state.forced ?? 0) + 1;
  }
  return myHand;
}

function takeTurn(state, cfg, chooseSource, decide, random = Math.random, keepOne = null) {
  const me = state.turn, them = nextPlayer(state);
  let before = state.sides[me].length;  // melds in front before the turn's play
  if (state.stocks) state.stock = state.stocks[me];
  let hand = [...state.hands[me]];
  const taken = new Set(), draws = [];
  // cfg.meldOnReshuffle: when the stock runs out, everyone lays down a meld they hold (this player from `hand`)
  const reshuffling = cfg.meldOnReshuffle ? () => { hand = forcedMelds(state, cfg, me, hand); } : null;
  const drawUp = () => {
  let need;
  while ((need = target(state, me, cfg) + 1 - hand.length) > 0) {
    if (!readyStock(state, random, reshuffling)) break;
    // Players never take back a card they threw away themselves (otherwise two players can pass the same few cards
    // round for ever; no person would)
    const top = state.discard[state.discard.length - 1];
    const source = cfg.refill === 'stock' || !state.discard.length || state.thrown[me].has(key(top)) ? 'stock'
      : chooseSource(state, hand, need);
    let card = source === 'discard' ? state.discard.pop() : state.stock.pop();
    if (source === 'stock' && cfg.stockLook > 1 && keepOne) {
      const seen = [card];
      while (seen.length < cfg.stockLook && state.stock.length) seen.push(state.stock.pop());
      card = keepOne(state, hand, seen, need);
      state.stock.unshift(...seen.filter(c => c !== card));
    }
    if (source === 'discard') { taken.add(card); state.picked?.[me].add(card); }
    hand.push(card);
    draws.push(source);
  }
  };
  drawUp();
  let { play, discard } = decide(state, hand, taken);
  before = state.sides[me].length;  // (a forced meld while drawing counts)
  if (play && cfg.noDiscardAfterPlay) {
    // meld instead of discarding; draw up to the new target unless that goes out
    hand = hand.filter(c => !play.cards.includes(c));
    if (play.kind === 'meld') state.sides[me].push(play.meld);
    else if (play.kind === 'add') state.sides[me][state.sides[me].indexOf(play.from)] = play.meld;
    else moveStolen(state, me, play);
    if (discard !== null && discard !== undefined) { hand = hand.filter(c => c !== discard); state.discard.push(discard); state.thrown[me].add(key(discard)); }
    const plays = [play];
    // more plays this turn, until the player chooses to stop (a choice with no play) or runs out of cards
    while (cfg.multiPlay && hand.length && (discard === null || discard === undefined)) {
      if (play.kind === 'steal') state.stolen = { meld: play.meld, turn: state.turns };
      const next = decide(state, hand, taken) ?? {};
      if (!next.play) break;
      play = next.play; plays.push(play);
      hand = hand.filter(c => !play.cards.includes(c));
      if (play.kind === 'meld') state.sides[me].push(play.meld);
      else if (play.kind === 'add') state.sides[me][state.sides[me].indexOf(play.from)] = play.meld;
      else moveStolen(state, me, play);
      discard = next.discard;
      if (discard !== null && discard !== undefined) { hand = hand.filter(c => c !== discard); state.discard.push(discard); state.thrown[me].add(key(discard)); }
    }
    if (hand.length || !canGoOutWith(play, cfg, before)) {  // not out: draw up to the target (no discard to come)
      let need;
      while ((need = target(state, me, cfg) - hand.length) > 0) {
        if (!readyStock(state, random, reshuffling)) break;
        const top = state.discard[state.discard.length - 1];
        const source = cfg.refill === 'stock' || !state.discard.length || state.thrown[me].has(key(top)) ? 'stock'
          : chooseSource(state, hand, need);
        const card = source === 'discard' ? state.discard.pop() : state.stock.pop();
        if (source === 'discard') { taken.add(card); state.picked?.[me].add(card); }
        hand.push(card); draws.push(source);
      }
      // above the target (a one-card steal): discard down to it
      while (hand.length > target(state, me, cfg)) {
        const extra = decide(state, hand, taken, true).discard;
        if (extra === null || extra === undefined) break;
        hand = hand.filter(c => c !== extra);
        state.discard.push(extra);
        state.thrown[me].add(key(extra));
        discard = extra;
      }
    }
    state.stolen = play.kind === 'steal' ? { meld: play.meld, turn: state.turns } : state.stolen;
    state.hands[me] = hand;
    if (state.picked) state.picked[me] = new Set([...state.picked[me]].filter(c => hand.includes(c)));
    state.turns++;
    if (!hand.length && canGoOutWith(play, cfg, before)) state.winner = me;
    else if (state.turns >= cfg.maxTurns) state.winner = -1;
    flipIfEmpty(state, cfg, them, random);
    state.turn = them;
    return { draws, play, discard, plays };
  }
  if (play) {
    hand = hand.filter(c => !play.cards.includes(c));
    if (play.kind === 'meld') state.sides[me].push(play.meld);
    else if (play.kind === 'add') state.sides[me][state.sides[me].indexOf(play.from)] = play.meld;
    else moveStolen(state, me, play);
    // Drawing back up straight after the play (unless it goes out), then choosing the discard from the new hand
    if (cfg.drawAfterPlay && !(hand.length <= 1 && canGoOutWith(play, cfg, before))) {
      drawUp();
      ({ discard } = decide(state, hand, taken, true));
    }
  }
  let left = hand;
  if (discard !== null && discard !== undefined) {
    left = left.filter(c => c !== discard);
    state.discard.push(discard);
    state.thrown[me].add(key(discard));
  }
  if (play?.kind === 'steal') state.stolen = { meld: play.meld, turn: state.turns };
  state.hands[me] = left;
  if (state.picked) state.picked[me] = new Set([...state.picked[me]].filter(c => left.includes(c)));
  state.turns++;
  if (!left.length && canGoOutWith(play, cfg, before)) state.winner = me;
  else if (state.turns >= cfg.maxTurns) state.winner = -1;  // stalled
  flipIfEmpty(state, cfg, them, random);
  state.turn = them;
  return { draws, play, discard };
}

// cfg.flipWhenEmpty: if the turn left the discard pile empty, turn over the top card of the stock (the next player's
// share of it, when each seat draws from its own: duplicate.js), so the next player can take it or draw from the stock
function flipIfEmpty(state, cfg, next, random) {
  if (!cfg.flipWhenEmpty || state.winner !== null || state.discard.length) return;
  if (state.stocks) state.stock = state.stocks[next];
  if (!readyStock(state, random)) return;
  state.discard.push(state.stock.pop());
  state.flips = (state.flips ?? 0) + 1;
}

// The legal ways to finish a turn with this hand: each play (or none) with each allowed discard. A play that would
// empty the hand must go out under the go-out rule; a play may not leave only cards that can't be discarded.
function finishes(state, cfg, hand, taken, noPlay = false) {
  const out = [], melds = state.sides[state.turn].length;
  if (cfg.discardTaken) taken = new Set();  // nothing is barred from the discard
  const canGoOutWith = (play, cfg) => canOut(play, cfg, melds);
  const options = noPlay ? [null] : [null, ...plays(state, cfg, hand)];
  for (const play of options) {
    const rest = play ? hand.filter(c => !play.cards.includes(c)) : hand;
    if (!rest.length) {
      // a play that empties the hand goes out; if it isn't allowed to (out only by stealing), then with no discard
      // after a play the player simply draws back up
      if (canGoOutWith(play, cfg) || cfg.noDiscardAfterPlay) out.push({ play, discard: null });
      continue;
    }
    if (play && cfg.noDiscardAfterPlay) {  // no discard after a play, except a last card that goes out
      if (rest.length === 1 && cfg.lastCardOut && canGoOutWith(play, cfg)) {
        if (!taken.has(rest[0])) out.push({ play, discard: rest[0] });
      } else out.push({ play, discard: null });
      continue;
    }
    const seen = new Set();
    for (const c of rest) {
      if (taken.has(c) || seen.has(key(c))) continue;
      seen.add(key(c));
      if (rest.length === 1 && !canGoOutWith(play, cfg)) continue;  // would go out by a play that can't
      out.push({ play, discard: c });
    }
  }
  return out;
}

const canOut = (...a) => canGoOutWith(...a);
module.exports = { BASE, rankOf, suitOf, isJoker, key, JOKER, name, makeMeld, matches, blocked, target, newGame, plays, finishes,
  takeTurn, stretches, runExtensions, canGoOutWith, shuffle, victims, moveStolen, nextPlayer };
