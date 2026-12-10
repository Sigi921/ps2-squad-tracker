'use strict';
// Trägt deinen GitHub-Namen und den Repo-Namen in package.json und install-linux.sh ein.
// Aufruf: node scripts/set-repo.js DEIN-NAME [repo-name]
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const owner = process.argv[2], repo = process.argv[3] || 'ps2-squad-tracker';
if (!owner || !/^[A-Za-z0-9-]{1,39}$/.test(owner) || !/^[\w.-]{1,100}$/.test(repo)) {
  console.error('Aufruf: node scripts/set-repo.js DEIN-GITHUB-NAME [repo-name]   (Name nur Buchstaben, Zahlen, Bindestrich)');
  process.exit(1);
}
const pj = path.join(root, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pj, 'utf8'));
pkg.repository = { type: 'git', url: `https://github.com/${owner}/${repo}.git` };
pkg.homepage = `https://github.com/${owner}/${repo}`;
pkg.build.publish = [{ provider: 'github', owner, repo, releaseType: 'release' }];
fs.writeFileSync(pj, JSON.stringify(pkg, null, 2) + '\n');
const sh = path.join(root, 'install-linux.sh');
let t = fs.readFileSync(sh, 'utf8');
t = t.replace(/REPO="\$\{PS2_REPO:-[^}]*\}"/, `REPO="\${PS2_REPO:-${owner}/${repo}}"`);
fs.writeFileSync(sh, t);
console.log(`Eingetragen: github.com/${owner}/${repo}`);
