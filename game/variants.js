// The Rum-Runner variants tried, each a set of changes from the baseline in rules.js (BASE) and the number of rules
// a player has to learn. The baseline has 9:
//   1. Two decks; deal 7 each; the rest is the stock, with one card turned up as the discard pile.
//   2. Draw one card at a time, from the stock or the discard pile, until you hold your target + 1.
//   3. Your target is 7 minus the melds in front of you (never below 3).
//   4. You may lay down one meld (a run of 3+ in a suit, or 3+ of a rank).
//   5. Or steal: add 3+ cards to one of your opponent's melds, and it moves to your side.
//   6. Discard one card (not one you took from the discard pile this turn).
//   7. Empty your hand to win.
//   8. Blocking: no two melds on the table may match (runs in the same suit, or sets of the same rank).
//   9. Aces are high or low.

const VARIANTS = [
  { name: 'base', label: 'Baseline (design notes)', changes: {}, rules: 9 },

  // The rules as played in play.html after the first games: 8 cards, steal with 2+, no discard after a meld (draw up
  // to the target instead)
  { name: 'fun', label: '7 cards, steal with 1+, 2 melds in front to go out, no blocking, no discard after a meld',
    changes: { handMax: 7, blockScope: 'none', stealMin: 1, noDiscardAfterPlay: true, meldsToGoOut: 2 }, rules: 9 },
  { name: 'fun-any', label: 'The same, but going out with no melds in front (before the 2-meld rule)',
    changes: { handMax: 7, blockScope: 'none', stealMin: 1, noDiscardAfterPlay: true }, rules: 9 },
  { name: 'fun-multi', label: 'The same, with any number of melds and steals in a turn',
    changes: { handMax: 7, blockScope: 'none', stealMin: 1, noDiscardAfterPlay: true, multiPlay: true }, rules: 9 },
  { name: 'current', label: '8 cards, steal with 2+, no discard after a meld',
    changes: { handMax: 8, stealMin: 2, noDiscardAfterPlay: true }, rules: 9 },

  // One rule at a time, in the design notes' order
  { name: 'out-steal', label: 'Go out only by stealing', changes: { goOut: 'steal' }, rules: 9 },
  { name: 'steal-2', label: 'Steal by adding 2+ cards', changes: { stealMin: 2 }, rules: 9 },
  { name: 'steal-1', label: 'Steal by adding 1+ card', changes: { stealMin: 1 }, rules: 9 },
  { name: 'no-steal', label: 'No stealing', changes: { stealMin: 0 }, rules: 8 },
  { name: 'block-overlap', label: 'Runs block only if they overlap', changes: { blockRun: 'overlap' }, rules: 9 },
  { name: 'no-block', label: 'No blocking', changes: { blockScope: 'none' }, rules: 8 },
  { name: 'add-own', label: 'May add 1+ card to your own meld (as the turn’s play)', changes: { addOwn: 1 }, rules: 10 },
  { name: 'hand-8', label: 'Target 8 minus melds (deal 8)', changes: { handMax: 8 }, rules: 9 },
  { name: 'hand-6', label: 'Target 6 minus melds (deal 6)', changes: { handMax: 6 }, rules: 9 },
  { name: 'min-4', label: 'Target never below 4', changes: { handMin: 4 }, rules: 9 },
  { name: 'stock-only', label: 'Draw only from the stock', changes: { refill: 'stock' }, rules: 8 },
  { name: 'one-deck', label: 'One deck', changes: { decks: 1 }, rules: 9 },
  { name: 'minimal', label: 'No stealing, no blocking', changes: { stealMin: 0, blockScope: 'none' }, rules: 7 },

  // Ur-length games (about 165 turns). Bigger hands alone don't get there: with blocking, more and more games never
  // finish (players run out of legal melds), and without it games lengthen only slowly. Melds of 4+ cards do.
  { name: 'm4', label: 'Melds of 4+ cards (target never below 4)', changes: { meldMin: 4, handMin: 4, maxTurns: 600 }, rules: 9 },
  { name: 'm4-noblock-8', label: 'Melds of 4+, no blocking, target 8 minus melds',
    changes: { meldMin: 4, handMin: 4, handMax: 8, blockScope: 'none', maxTurns: 600 }, rules: 8 },
  { name: 'm4-noblock-9', label: 'Melds of 4+, no blocking, target 9 minus melds',
    changes: { meldMin: 4, handMin: 4, handMax: 9, blockScope: 'none', maxTurns: 600 }, rules: 8 },
  { name: 'm4-noblock-stock', label: 'Melds of 4+, no blocking, draw only from the stock',
    changes: { meldMin: 4, handMin: 4, blockScope: 'none', refill: 'stock', maxTurns: 600 }, rules: 7 },
  { name: 'm4-minimal-8', label: 'Melds of 4+, no blocking, no stealing, target 8 minus melds',
    changes: { meldMin: 4, handMin: 4, handMax: 8, blockScope: 'none', stealMin: 0, maxTurns: 600 }, rules: 7 },
  { name: 'm4-minimal-stock', label: 'Melds of 4+, no blocking, no stealing, draw only from the stock',
    changes: { meldMin: 4, handMin: 4, blockScope: 'none', stealMin: 0, refill: 'stock', maxTurns: 600 }, rules: 6 },

  // Bigger hands (shown not to work above; kept for the record)
  { name: 'hand-9', label: 'Target 9 minus melds (deal 9)', changes: { handMax: 9 }, rules: 9 },
  { name: 'hand-10', label: 'Target 10 minus melds (deal 10)', changes: { handMax: 10 }, rules: 9 },
  { name: 'min-5', label: 'Target never below 5', changes: { handMin: 5 }, rules: 9 },
  { name: 'hand-10-min-4', label: 'Target 10 minus melds, never below 4', changes: { handMax: 10, handMin: 4 }, rules: 9 },

  // To make skill count for more
  { name: 'look-2', label: 'Drawing from the stock: look at 2, keep 1, other to the bottom', changes: { stockLook: 2 },
    rules: 10 },
];

module.exports = { VARIANTS };
