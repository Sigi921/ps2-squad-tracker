'use strict';
// Prüft nach dem Bauen, ob alle Laufzeit-Pakete wirklich in der fertigen App stecken.
// Aufruf: node scripts/verify-package.js [pfad/zu/app.asar]   (ohne Pfad: dist/win-unpacked bzw. dist/linux-unpacked)
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const candidates = [process.argv[2], 'dist/win-unpacked/resources/app.asar', 'dist/linux-unpacked/resources/app.asar'].filter(Boolean).map(p => path.resolve(root, p));
const asarFile = candidates.find(p => fs.existsSync(p));
if (!asarFile) { console.log('Keine app.asar gefunden (zuerst bauen).'); process.exit(2); }
let asar;
try { asar = require('@electron/asar'); } catch (_) { asar = require('asar'); }
const entries = new Set(asar.listPackage(asarFile).map(p => p.replace(/\\/g, '/')));
const missing = Object.keys(pkg.dependencies || {}).filter(n => ![...entries].some(e => e.endsWith('/node_modules/' + n + '/package.json')));
if (missing.length) {
  console.log('FEHLER: In der fertigen App fehlen Pakete: ' + missing.join(', '));
  console.log('Bitte "npm install" ausfuehren und neu bauen.');
  process.exit(1);
}
console.log('OK: alle ' + Object.keys(pkg.dependencies).length + ' Laufzeit-Pakete stecken in der App (' + path.relative(root, asarFile) + ').');
