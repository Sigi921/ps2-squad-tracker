'use strict';
// Schutz gegen "Cannot find module" in der gepackten App: Alles, was das Programm von außen lädt,
// muss unter "dependencies" stehen (devDependencies landen nicht in der EXE).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { builtinModules } = require('module');

const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

function files(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) files(f, out); else if (/\.js$/.test(e.name)) out.push(f);
  }
  return out;
}

test('Alle von der App geladenen Pakete stehen unter dependencies', () => {
  const src = [path.join(root, 'main.js'), path.join(root, 'preload.js'), ...files(path.join(root, 'lib')), ...files(path.join(root, 'renderer'))];
  const need = new Map();
  for (const f of src) {
    for (const m of fs.readFileSync(f, 'utf8').matchAll(/require\(\s*['"]([^./'"][^'"]*)['"]\s*\)/g)) {
      const name = m[1].startsWith('@') ? m[1].split('/').slice(0, 2).join('/') : m[1].split('/')[0];
      if (!need.has(name)) need.set(name, path.relative(root, f));
    }
  }
  const missing = [];
  for (const [name, where] of need) {
    if (name === 'electron' || name.startsWith('node:') || builtinModules.includes(name)) continue;
    if (!(pkg.dependencies && pkg.dependencies[name])) missing.push(`${name} (in ${where})`);
  }
  assert.deepEqual(missing, [], 'fehlt unter "dependencies": ' + missing.join(', '));
});
