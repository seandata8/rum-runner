// Plays one Rum-Runner game and records it: each turn's state for fitting the win-chance model, what happened, and
// the points of winning chance each rated player gave up.

const { newGame, takeTurn } = require('./rules.js');
const { greedy, rated } = require('./players.js');
const { features } = require('./model.js');
const { smart } = require('./smart.js');
const { lookahead, view } = require('./ai.js');
const { learned } = require('./learned.js');
const models = {};
const modelFrom = file => (models[file] ??= JSON.parse(require('fs').readFileSync(file, 'utf8')).model);

// players: names ('greedy', 'smart', 'lookahead:<play-outs>[:<margin>]', 'learned:<model file>', 'best', 'soft:1.2', or a level with its temperature in
// `temperatures`). 'smart' and 'lookahead' decide on view(), which hides the opponent's hand and the stock.
function playGame(cfg, players, { weights, temperatures = {} } = {}) {
  const state = newGame(cfg);
  const agents = players.map(p => {
    if (p === 'greedy') return greedy;
    if (p === 'smart' || p.startsWith('lookahead') || p.startsWith('learned:')) {
      const inner = p === 'smart' ? smart(cfg)
        : p.startsWith('learned:') ? learned(cfg, modelFrom(p.slice(8)))
        : lookahead(cfg, Number(p.split(':')[1] ?? 40), { margin: Number(p.split(':')[2] ?? 1) });
      return {
        source: (s, hand, need) => inner.source(view(s, s.turn), hand, need),
        keep: (s, hand, cards, need) => inner.keep(view(s, s.turn), hand, cards, need),
        decide: (s, c, hand, taken, noPlay) => inner.decide(view(s, s.turn), cfg, hand, taken, noPlay),
      };
    }
    const t = p === 'best' ? 0 : p.startsWith('soft:') ? Number(p.slice(5)) : temperatures[p];
    return rated(t, weights, cfg);
  });
  const rows = [features(state, cfg, 0)];  // before each turn, from the mover's side
  const movers = [0];
  let steals = 0, melds = 0, lastPlay = null, finalCards = 0, meldsBefore = 0;
  while (state.winner === null) {
    const me = state.turn, agent = agents[me], before = state.sides[me].length;
    const { play, plays = [play] } = takeTurn(state, cfg,
      (s, hand, need) => agent.source(s, hand, need),
      (s, hand, taken, noPlay) => agent.decide(s, cfg, hand, taken, noPlay), Math.random,
      (s, hand, cards, need) => agent.keep(s, hand, cards, need));
    for (const p of plays) { if (p?.kind === 'steal') steals++; if (p?.kind === 'meld') melds++; }
    lastPlay = play?.kind ?? null;
    if (state.winner === me) { finalCards = play ? play.cards.length : 0; meldsBefore = before; }
    if (state.winner === null) { rows.push(features(state, cfg, state.turn)); movers.push(state.turn); }
  }
  const stalled = state.winner === -1;
  return {
    players, result: stalled ? 0.5 : state.winner === 0 ? 1 : 0, stalled, turns: state.turns, steals, melds,
    endedBy: stalled ? null : lastPlay, finalCards, meldsBefore, rows, movers,
    lost: agents.map(a => +(a.lost ? a.lost() : 0).toFixed(2)),
  };
}

module.exports = { playGame };
