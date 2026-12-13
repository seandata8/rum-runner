// Does the rule "you can't discard a card you took from the discard pile this turn" matter? Without it, a player can
// pass: take the top discard and throw it straight back, so nothing changes but the turn.
//
// The usual computer players only take a discard they want to keep, so they would never pass. drawer() is the Expert
// (the learned player) with one more step of thought when it draws before its play: it compares taking the top discard
// (and then whatever it would do with it, which, if passing is allowed, includes throwing it straight back) with drawing
// from the stock (averaged over k cards it might draw, from what it hasn't seen). With pass: false it plays under the
// rule even when the game allows passing, which isolates what passing itself is worth.
//
// Run with: node game/passing.js [pairs] [rule changes as JSON]   → game/results/passing.md

const R = require('./rules.js');
const { learned, choiceFeatures, predict } = require('./learned.js');

function drawer(cfg, model, { pass = true, k = 12 } = {}) {
  const own = pass ? cfg : { ...cfg, discardTaken: false };
  const base = learned(own, model);
  // the best the model rates any way of finishing the turn with `hand` (1 if it goes out)
  const best = (state, hand, taken) => {
    const me = state.turn, options = R.finishes(state, own, hand, taken);
    if (!options.length) return 0;
    if (options.some(o => hand.length - (o.play ? o.play.cards.length : 0) - (o.discard === null ? 0 : 1) === 0
      && R.canGoOutWith(o.play, own, state.sides[me].length))) return 1;
    return Math.max(...choiceFeatures(state, own, hand, options).map(x => predict(model, x)));
  };
  const player = {
    passes: 0,
    keep: base.keep,
    source(state, hand, need) {
      const top = state.discard[state.discard.length - 1];
      if (need !== 1 || top === undefined) return base.source(state, hand, need);
      const take = best(state, [...hand, top], new Set([top]));
      // state is the player's view: its stock holds everything the player hasn't seen, shuffled
      const pool = state.stock, n = Math.min(k, pool.length);
      let stock = 0;
      for (let i = 0; i < n; i++) stock += best(state, [...hand, pool[pool.length - 1 - i]], new Set()) / n;
      return take > stock ? 'discard' : 'stock';
    },
    decide(state, cfg2, hand, taken, noPlay = false) {
      const r = base.decide(state, cfg2, hand, taken, noPlay);
      if (!noPlay && !r.play && r.discard !== null && r.discard !== undefined && taken.has(r.discard)) player.passes++;
      return r;
    },
  };
  return player;
}

module.exports = { drawer };

if (require.main === module) {
  const fs = require('fs');
  const path = require('path');
  const { match } = require('./duplicate.js');
  const { VARIANTS } = require('./variants.js');
  const pairs = Number(process.argv[2] ?? 1000), changes = JSON.parse(process.argv[3] ?? '{}');
  const ban = { ...R.BASE, ...VARIANTS.find(v => v.name === 'fun').changes, maxTurns: 600, ...changes };
  const allow = { ...ban, discardTaken: true };
  const runs = [
    ['passing allowed', allow, 'drawer', 'drawer:{"pass":false}', 'What passing is worth: the same player, passing or not'],
    ['passing allowed', allow, 'drawer', 'drawer', 'Both may pass'],
    ['the rule (no passing)', ban, 'drawer', 'drawer', 'Neither may pass'],
    ['passing allowed', allow, 'drawer', 'smart', 'Against Advanced, passing allowed'],
    ['the rule (no passing)', ban, 'drawer', 'smart', 'Against Advanced, under the rule'],
  ];
  const t0 = Date.now(), lines = [`# Passing (game/passing.js)`, '',
    `${pairs} deals, each played both ways round. "drawer" is the Expert thinking one step ahead about where to draw from` +
    ` (passing.js). Rules: the game's rules${Object.keys(changes).length ? ' with ' + JSON.stringify(changes) : ''}.`, '',
    '| Match | Rules | Score of the first | Passes a game | Turns | Unfinished |', '|---|---|---|---|---|---|'];
  (async () => {
    for (const [rules, cfg, a, b, label] of runs) {
      const r = await match(cfg, a, b, pairs);
      const row = `| ${label} (${a} vs ${b}) | ${rules} | ${(100 * r.score).toFixed(1)}% ±${(100 * r.margin).toFixed(1)} | ${r.passes.toFixed(2)} | ${r.turns.toFixed(1)} | ${(100 * r.unfinished).toFixed(2)}% |`;
      lines.push(row);
      console.log(`[${((Date.now() - t0) / 60000).toFixed(1)} min] ${row}`);
    }
    fs.writeFileSync(path.join(__dirname, 'results', 'passing.md'), lines.join('\n') + '\n');
  })();
}
