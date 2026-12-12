// How close a hand is: the fewest cards it is missing to go out (a play of `target` cards that the go-out rule allows),
// and to make any play at all (the smallest legal meld, steal or addition). Seen by a spectator who sees both hands.
// These drive the win-chance model (model.js) and so every rated player.

const { rankOf, suitOf, isJoker, matches, target, plays, victims } = require('./rules.js');

const CAP = 5;

function readiness(state, cfg, p, hand = state.hands[p]) {
  const t = target(state, p, cfg), theirs = victims(state, p, cfg).flatMap(v => state.sides[v]);  // melds p may steal
  // jokers fill missing cards: in a new meld (which still needs 2 real cards), and in a steal if jokers may steal
  const wild = hand.filter(isJoker).length;
  const fill = (miss, have) => wild ? Math.max(0, miss - wild, 2 - have) : miss;
  const fillAdd = miss => wild && cfg.jokerSteal !== false ? Math.max(0, miss - wild) : miss;
  // what the hand holds: a bitmask of ranks per suit (bit r for rank r; ace also as bit 14), copies per rank, suits
  // per rank
  const bits = [0, 0, 0, 0], count = new Array(15).fill(0), suits = new Array(15).fill(0);
  for (const c of hand) {
    const r = rankOf(c), s = suitOf(c);
    bits[s] |= 1 << r;
    if (r === 1) bits[s] |= 1 << 14;
    count[r]++;
    suits[r] |= 1 << s;
  }
  const has = (s, r) => {
    if (cfg.ace === 'wrap') r = ((r - 1) % 13 + 13) % 13 + 1;
    else if (r === 14 && cfg.ace !== 'both') return false;
    else if (r < 1 || r > 14) return false;
    return (bits[s] >> r) & 1;
  };
  const top = cfg.ace === 'low' ? 13 : 14;
  const setHave = (r, size) => cfg.setDistinct ? Math.min(popcount(suits[r]), size) : Math.min(count[r], size);
  const setFits = size => !cfg.setDistinct || size <= 4;

  const blockers = cfg.blockScope === 'none' ? [] : cfg.blockScope === 'own' ? state.sides[p] : state.sides.flat();
  const blockedShape = shape => blockers.some(m => matches(shape, m, cfg));

  // Cards (rank and suit, as suit * 16 + rank) that would complete a going-out shape missing just one
  const outs = new Set();
  let collect = false;
  const missingOne = (s, lo, hi) => {
    if (!collect) return;
    for (let r = lo; r <= hi; r++) if (!has(s, r)) outs.add(s * 16 + ((r - 1) % 13 + 1));
  };
  // Fewest missing cards for a new meld of exactly `size` cards
  function newMeld(size) {
    let best = CAP;
    if (setFits(size)) for (let r = 1; r <= 13; r++) {
      if (blockedShape({ type: 'set', rank: r })) continue;
      const miss = fill(size - setHave(r, size), setHave(r, size));
      if (miss === 1 && collect) for (let s = 0; s < 4; s++) outs.add(s * 16 + r);
      best = Math.min(best, miss);
    }
    if (size <= 13) for (let s = 0; s < 4; s++) {
      const last = cfg.ace === 'wrap' ? 13 : top - size + 1;
      for (let low = 1; low <= last; low++) {
        const high = low + size - 1;
        if (blockedShape({ type: 'run', suit: s, low, high })) continue;
        let have = 0;
        for (let r = low; r <= high; r++) have += has(s, r);
        if (fill(size - have, have) === 1) missingOne(s, low, high);
        best = Math.min(best, fill(size - have, have));
      }
    }
    return best;
  }
  // Fewest missing cards to add exactly `size` cards to meld m
  function addTo(m, size) {
    if (m.type === 'set') {
      if (cfg.setDistinct && m.cards.length + size > 4) return CAP;
      const miss = fillAdd(size - setHave(m.rank, size));
      if (miss === 1 && collect) for (let s = 0; s < 4; s++) outs.add(s * 16 + m.rank);
      return miss;
    }
    let best = CAP;
    for (let below = 0; below <= size; below++) {
      const lo = m.low - below, hi = m.high + (size - below);
      if (cfg.ace !== 'wrap' && (lo < 1 || hi > top)) continue;
      if (hi - lo >= 13) continue;
      let have = 0;
      for (let r = lo; r < m.low; r++) have += has(m.suit, r);
      for (let r = m.high + 1; r <= hi; r++) have += has(m.suit, r);
      if (fillAdd(size - have) === 1) { missingOne(m.suit, lo, m.low - 1); missingOne(m.suit, m.high + 1, hi); }
      best = Math.min(best, fillAdd(size - have));
    }
    return best;
  }
  const canSteal = size => cfg.stealMin > 0 && size >= cfg.stealMin && (!cfg.stealExact || size === cfg.stealMin);
  const canAdd = size => cfg.addOwn > 0 && size >= cfg.addOwn;

  // Going out: a play of exactly t cards (the drawn hand has t + 1, one is discarded)
  let out = CAP;
  collect = true;
  if (cfg.goOut === 'any') out = Math.min(out, newMeld(t));
  if (canSteal(t)) for (const m of theirs) out = Math.min(out, addTo(m, t));
  if (cfg.goOut !== 'steal' && canAdd(t)) for (const m of state.sides[p]) out = Math.min(out, addTo(m, t));

  collect = false;
  // Any play: the smallest of each kind
  let play = newMeld(cfg.meldMin ?? 3);
  if (cfg.stealMin > 0) for (const m of theirs) play = Math.min(play, addTo(m, cfg.stealMin));
  if (cfg.addOwn > 0) for (const m of state.sides[p]) play = Math.min(play, addTo(m, cfg.addOwn));

  if (state.sides[p].length < (cfg.meldsToGoOut ?? 0)) { out = CAP; outs.clear(); }  // not enough melds yet to go out
  return { target: t, out: Math.min(out, CAP), play: Math.min(play, CAP), draws: Math.max(0, t + 1 - hand.length),
    melds: state.sides[p].length, outs: out === 1 ? outs.size : 0, ...inHand(state, cfg, p, hand) };
}

// How many melds the hand could lay down, one after another (taking the longest each time), and how many near-melds
// (two cards a third would complete) are left after that
function inHand(state, cfg, p, hand) {
  let rest = hand, ready = 0;
  const sides = state.sides.map(side => side.slice());
  while (ready < 3) {
    const options = plays({ ...state, sides, turn: p }, cfg, rest).filter(o => o.kind === 'meld');
    if (!options.length) break;
    const longest = options.reduce((a, b) => b.cards.length > a.cards.length ? b : a);
    rest = rest.filter(c => !longest.cards.includes(c));
    sides[p].push(longest.meld);
    ready++;
  }
  let near = 0;
  const used = new Set();
  for (let i = 0; i < rest.length; i++) {
    if (used.has(i)) continue;
    for (let j = i + 1; j < rest.length; j++) {
      if (used.has(j)) continue;
      const a = rest[i], b = rest[j], d = Math.abs(rankOf(a) - rankOf(b));
      if (rankOf(a) === rankOf(b) || (suitOf(a) === suitOf(b) && (d <= 2 || d >= 11))) {
        used.add(i); used.add(j); near++;
        break;
      }
    }
  }
  return { ready, near };
}

function popcount(x) { let n = 0; while (x) { n += x & 1; x >>= 1; } return n; }

module.exports = { readiness, CAP };
