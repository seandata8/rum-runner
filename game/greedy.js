// The design notes' rule of thumb ('greedy'). Goes out when it can, otherwise steals, otherwise lays down the biggest
// meld; takes the discard when it connects with the hand (same rank, or same suit within two); discards the card with
// the fewest connections, highest first. It uses only its own hand and the table.

const { rankOf, suitOf, isJoker, finishes, canGoOutWith } = require('./rules.js');

function connections(card, hand) {
  if (isJoker(card)) return 10;  // wild: fits anything
  let n = 0;
  const r = rankOf(card), s = suitOf(card);
  for (const c of hand) {
    if (c === card) continue;
    if (rankOf(c) === r) n++;
    else if (suitOf(c) === s) {
      const d = Math.abs(rankOf(c) - r);
      if (d <= 2 || d >= 11) n++;  // ace next to king and queen too
    }
  }
  return n;
}

const greedy = {
  source(state, hand) {
    return connections(state.discard[state.discard.length - 1], hand) > 0 ? 'discard' : 'stock';
  },
  keep(state, hand, cards) {  // looking at several stock cards: keep the best connected
    return cards.reduce((a, b) => connections(b, [...hand, b]) > connections(a, [...hand, a]) ? b : a);
  },
  decide(state, cfg, hand, taken, noPlay = false) {  // noPlay: only a discard (after drawing back up)
    const options = finishes(state, cfg, hand, taken, noPlay);
    if (!options.length) return { play: null, discard: null };  // nothing allowed (only cards taken this turn): pass
    const out = options.find(o => goesOut(o, hand, cfg, state.sides[state.turn].length));
    if (out) return out;
    const size = o => o.play ? o.play.cards.length + (o.play.kind === 'steal' ? 100 : 0) : 0;
    const biggest = Math.max(...options.map(size));
    const chosen = options.filter(o => size(o) === biggest);
    // the discard: fewest connections with what stays, then the highest rank
    const score = o => {
      const rest = o.play ? hand.filter(c => !o.play.cards.includes(c)) : hand;
      return o.discard === null ? 0 : connections(o.discard, rest) * 100 - rankOf(o.discard);
    };
    return chosen.reduce((a, b) => score(b) < score(a) ? b : a);
  },
};

// melds: how many melds the player has in front of them (some rules need a number of them to go out)
function goesOut(option, hand, cfg, melds = Infinity) {
  const left = hand.length - (option.play ? option.play.cards.length : 0) - (option.discard === null ? 0 : 1);
  return left === 0 && canGoOutWith(option.play, cfg, melds);
}

module.exports = { greedy, connections, goesOut };
