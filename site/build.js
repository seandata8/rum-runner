// Assembles the GitHub Pages site in _site/: the walkthrough (site/index.html), the page to play against the computer
// (built from game/play-template.html by game/build-play.js), its Pirate version (play-pirate.html, with its fonts), the
// printable rules and the artwork.
// Run with: node site/build.js   (then open _site/index.html)
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..'), out = path.join(root, '_site');
execFileSync(process.execPath, [path.join(root, 'game', 'build-play.js')], { stdio: 'inherit' });
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'images'), { recursive: true });
fs.copyFileSync(path.join(__dirname, 'index.html'), path.join(out, 'index.html'));
fs.copyFileSync(path.join(root, 'game', 'play.html'), path.join(out, 'play.html'));
fs.copyFileSync(path.join(root, 'game', 'play-pirate.html'), path.join(out, 'play-pirate.html'));
fs.cpSync(path.join(root, 'game', 'fonts'), path.join(out, 'fonts'), { recursive: true });
fs.copyFileSync(path.join(root, 'rules-sheet', 'rum-runner-rules.pdf'), path.join(out, 'rum-runner-rules.pdf'));
for (const f of fs.readdirSync(path.join(root, 'rules-sheet', 'images')))
  fs.copyFileSync(path.join(root, 'rules-sheet', 'images', f), path.join(out, 'images', f));
console.log('wrote _site/');
