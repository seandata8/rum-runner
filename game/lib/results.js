// The format every game's simulator writes, so analyses can compare games without knowing their rules.
//
// A results file holds one game per line, as JSON:
//   game:    'ur', 'checkers', ...
//   sides:   the two sides by the game's own names, the side that is measured first, e.g. ['dark', 'light']
//   players: who played each side, e.g. ['perfect', 'perfect']
//   result:  1 if sides[0] won, 0 if it lost, 0.5 for a draw
//   scores:  sides[0]'s expected score at the start and after each move: its chance of winning plus half its
//            chance of a draw. The other side's is 1 minus this.
//   suspense (optional): before each move, how much the chance could move on it (dice games, where this is exact)
//   draws (optional): the chance of a draw at the start and after each move, for games that can be drawn

const fs = require('fs');
const path = require('path');

const RESULTS = path.join(__dirname, '..', 'results');

function resultsFile(game, name) {
  return path.join(RESULTS, game, `${name}.jsonl`);
}

// Adds games to a results file, creating it if needed.
function saveGames(game, name, games) {
  const file = resultsFile(game, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, games.map(g => JSON.stringify({ game, ...g })).join('\n') + '\n');
  return file;
}

function loadGames(file) {
  return fs.readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line));
}

// Every results file, as { game, name, file }.
function allResults() {
  return fs.readdirSync(RESULTS, { withFileTypes: true }).filter(d => d.isDirectory()).flatMap(d =>
    fs.readdirSync(path.join(RESULTS, d.name)).filter(f => f.endsWith('.jsonl'))
      .map(f => ({ game: d.name, name: f.replace(/\.jsonl$/, ''), file: path.join(RESULTS, d.name, f) })));
}

module.exports = { saveGames, loadGames, allResults, resultsFile };
