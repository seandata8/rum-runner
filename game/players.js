// Rum-Runner players.
// - 'greedy': the design notes' rule of thumb. Goes out when it can, otherwise steals, otherwise lays down the biggest
//   meld; takes the discard when it connects with the hand (same rank, or same suit within two); discards the card
//   with the fewest connections, highest first.
// - rated players (lib/skill.js): every way to finish the turn is rated by the model's chance of winning
//   afterwards (model.js), and one is picked with some temperature: 'best' (always the top), 'soft:<temperature>',
//   or a tuned level, 'expert', 'strong' or 'casual'. A draw from the stock is rated by trying a few stock cards.

const { finishes } = require('./rules.js');
const { features, predict } = require('./model.js');
const { readiness } = require('./readiness.js');
const { pickBySkill } = require('./lib/skill.js');

const STOCK_TRIES = 3;

const { greedy, connections, goesOut } = require('./greedy.js');

// ---- Rated players ----

// The state after finishing a turn this way (without changing `state`)
function after(state, me, hand, option) {
  const sides = [state.sides[0].slice(), state.sides[1].slice()];
  const { play, discard } = option;
  let rest = play ? hand.filter(c => !play.cards.includes(c)) : hand;
  if (discard !== null) rest = rest.filter(c => c !== discard);
  if (play) {
    if (play.kind === 'meld') sides[me].push(play.meld);
    else if (play.kind === 'add') sides[me][sides[me].indexOf(play.from)] = play.meld;
    else { sides[1 - me].splice(sides[1 - me].indexOf(play.from), 1); sides[me].push(play.meld); }
  }
  const hands = me === 0 ? [rest, state.hands[1]] : [state.hands[0], rest];
  return { ...state, hands, sides, turn: 1 - me };
}

// My chance of winning (0-100) after each way of finishing the turn
function rateFinishes(state, cfg, weights, hand, taken, noPlay = false) {
  const me = state.turn;
  return finishes(state, cfg, hand, taken, noPlay).map(option => {
    if (goesOut(option, hand, cfg)) return { option, value: 100 };
    const next = after(state, me, hand, option);
    return { option, value: 100 * (1 - predict(weights, features(next, cfg, 1 - me))) };
  });
}
const bestOf = rated => Math.max(...rated.map(r => r.value));

function rated(temperature, weights, cfg) {
  let lost = 0;
  const choose = values => {
    const i = pickBySkill(values, temperature);
    lost += Math.max(...values) - values[i];
    return i;
  };
  // A hand after drawing `extra` more cards from the stock: tries a few, and averages the best finish
  const tryStock = (state, hand, taken, extra) => {
    if (extra === 0) return bestOf(rateFinishes(state, cfg, weights, hand, taken));
    let total = 0;
    const tries = Math.min(STOCK_TRIES, state.stock.length || 1);
    for (let k = 0; k < tries; k++) {
      const drawn = [];
      for (let i = 0; i < extra && state.stock.length; i++) drawn.push(state.stock[Math.floor(Math.random() * state.stock.length)]);
      total += bestOf(rateFinishes(state, cfg, weights, [...hand, ...drawn], taken));
    }
    return total / tries;
  };
  return {
    source(state, hand, need) {
      const top = state.discard[state.discard.length - 1];
      const takeTop = tryStock(state, [...hand, top], new Set([top]), need - 1);
      const fromStock = tryStock(state, hand, new Set(), need);
      return choose([takeTop, fromStock]) === 0 ? 'discard' : 'stock';
    },
    keep(state, hand, cards, need) {  // looking at several stock cards: rate keeping each
      const values = cards.map(c => tryStock(state, [...hand, c], new Set(), need - 1));
      return cards[choose(values)];
    },
    decide(state, cfg2, hand, taken, noPlay = false) {
      const options = rateFinishes(state, cfg, weights, hand, taken, noPlay);
      return options[choose(options.map(o => o.value))].option;
    },
    lost: () => lost,
  };
}

module.exports = { greedy, rated, connections, goesOut };
