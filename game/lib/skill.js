// Players of a chosen skill, the same way for every game, so that games can be compared with equally good players.
//
// Skill is measured as the points of winning chance a player gives up in a game against an equal opponent: the
// total, over its moves, of how much better the best move was than the one it chose. Perfect play gives up 0.
//
// A player of some skill picks a move the way people do: usually the best, often a close second, rarely a blunder.
// Each move's chance of being picked is proportional to exp(value / temperature), with values in points (0-100).
// The lower the temperature, the better the player. Each game tunes its temperatures to the targets in
// skill-levels.json (points given up a game): Expert 8, about Sean's best practice game; Advanced 18 (stored as 'strong'), about Sean's
// average; Casual 40. Games written in Python (backgammon) read the same file.

const LEVELS = require('./skill-levels.json');

// Picks one of `values` (points of winning chance for the player choosing) and returns its index.
function pickBySkill(values, temperature) {
  const best = Math.max(...values);
  if (temperature <= 0) return values.indexOf(best);
  const weights = values.map(v => Math.exp((v - best) / temperature));
  let r = Math.random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < weights.length; i++) if ((r -= weights[i]) <= 0) return i;
  return weights.length - 1;
}

// Finds the temperature at which `pointsLost(temperature)` (a player's average points given up per game, measured by
// playing games) reaches `target`. Higher temperatures give up more points, so this halves the range each time.
async function tune(target, pointsLost, { low = 0.01, high = 20, steps = 9 } = {}) {
  let found = { temperature: high, lost: Infinity };
  for (let step = 0; step < steps; step++) {
    const temperature = Math.sqrt(low * high);  // halfway on a log scale
    const lost = await pointsLost(temperature);
    console.log(`  temperature ${temperature.toFixed(3)}: gives up ${lost.toFixed(1)} points a game`);
    if (Math.abs(lost - target) < Math.abs(found.lost - target)) found = { temperature, lost };
    if (lost < target) low = temperature; else high = temperature;
  }
  return found;
}

module.exports = { LEVELS, pickBySkill, tune };
