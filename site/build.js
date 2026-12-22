// Assembles the GitHub Pages site in _site/: the walkthrough (site/index.html), the page to play against the computer
// (play.html with its fonts, built from game/play-template.html by game/build-play.js), the earlier plain version of it
// (play-classic.html), the printable rules and the artwork.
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
fs.copyFileSync(path.join(root, 'game', 'play-classic.html'), path.join(out, 'play-classic.html'));
// play-pirate.html was the Pirate page's first address: send it on to play.html
fs.writeFileSync(path.join(out, 'play-pirate.html'), `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Rum-Runner</title>
<meta http-equiv="refresh" content="0; url=play.html"><link rel="canonical" href="play.html">
<script>location.replace('play.html' + location.hash);</script></head>
<body><a href="play.html">Play against the computer</a></body></html>
`);
fs.cpSync(path.join(root, 'game', 'fonts'), path.join(out, 'fonts'), { recursive: true });
fs.copyFileSync(path.join(root, 'rules-sheet', 'rum-runner-rules.pdf'), path.join(out, 'rum-runner-rules.pdf'));
for (const f of fs.readdirSync(path.join(root, 'rules-sheet', 'images')))
  fs.copyFileSync(path.join(root, 'rules-sheet', 'images', f), path.join(out, 'images', f));
console.log('wrote _site/');
