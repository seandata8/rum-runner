// Builds play.html (a page to play Rum-Runner against the computer) from play-template.html, and play-pirate.html from
// play-pirate-template.html, with the game's rules
// (rules.js) and the computer players (greedy.js, smart.js, learned.js and its model, ai.js) inlined, so the page works when opened straight from disk.
// Run with: node game/build-play.js
const fs = require('fs');
const path = require('path');
const wrap = file => `(function () {
  const module = { exports: {} };
  const require = name => __modules[name];
${fs.readFileSync(path.join(__dirname, file), 'utf8')}
  __modules['./${file}'] = module.exports;
})();`;
// the learned player's model (game/results/learned-fun.json, trained in the research project behind the rules)
const model = JSON.parse(fs.readFileSync(path.join(__dirname, 'results', 'learned-fun.json'), 'utf8')).model;
const modules = `const __modules = {};\n__modules['./learned-model.json'] = ${JSON.stringify(model)};\n${
  ['rules.js', 'readiness.js', 'greedy.js', 'smart.js', 'learned.js', 'ai.js'].map(wrap).join('\n')}`;
// play.html, and play-pirate.html (the Android app's Pirate look, drawn on a canvas; its fonts are in game/fonts/)
for (const [template, page] of [['play-template.html', 'play.html'], ['play-pirate-template.html', 'play-pirate.html']]) {
  const html = fs.readFileSync(path.join(__dirname, template), 'utf8').replace('/*MODULES*/', () => modules);
  fs.writeFileSync(path.join(__dirname, page), html);
  console.log('wrote game/' + page);
}
