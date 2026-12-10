'use strict';
// Prüft, ob alle Pakete aus package.json wirklich in node_modules liegen (Exit 1 = es fehlt etwas, dann "npm install").
// Hintergrund: Wird nur auf einen einzelnen Ordner geprüft, fällt ein neues Paket nach einem Update nicht auf
// und fehlt dann in der gebauten EXE ("Cannot find module ...").
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const names = [...Object.keys(pkg.dependencies || {}), ...Object.keys(pkg.devDependencies || {})];
const missing = names.filter(n => !fs.existsSync(path.join(root, 'node_modules', n, 'package.json')));
if (missing.length) { console.log('Fehlende Pakete: ' + missing.join(', ')); process.exit(1); }
process.exit(0);
