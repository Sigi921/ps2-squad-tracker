const test = require('node:test');
const assert = require('node:assert');
const Layout = require('../renderer/layout');

const W = (text, x0, y0, w = 60, h = 14) => ({ text, x0, y0, x1: x0 + w, y1: y0 + h });
const base = [W('OUTFIT', 786, 195), W('LOCATION', 1012, 199), W('BRAVO', 1187, 190), W('CHARLIE', 1358, 190), W('DELTAS', 1540, 190), W('ALPHA', 982, 158)];

test('Layout: Namensspalte, Tag-Spalte und Seiten-Squads aus Ankerwörtern', () => {
  const l = Layout.compute(base, { width: 1903, height: 1031 });
  assert.strictEqual(l.scale, 1);
  assert.strictEqual(l.big.name.x, 835);
  assert.ok(l.big.tag.x < 835 && l.big.tag.x + l.big.tag.w === 835);
  assert.deepStrictEqual(l.sides.map(s => s.label), ['BRAVO', 'CHARLIE', 'DELTA']);
});

test('Layout: skaliert mit der Auflösung (2560x1440 = Faktor 1,333)', () => {
  const k = 1.3333;
  const words = base.map(w => W(w.text, w.x0 * k, w.y0 * k, 60 * k, 14 * k));
  const l = Layout.compute(words, { width: 2537, height: 1375 });
  assert.ok(Math.abs(l.scale - k) < 0.01);
  assert.ok(Math.abs(l.big.name.x - 835 * k) < 3);
  assert.ok(Math.abs(l.big.name.w - 110 * k) < 2);
});

test('Layout: ohne Spaltenköpfe kein Ergebnis; Wörter anderswo (z. B. "Outfit" unten) stören nicht', () => {
  assert.strictEqual(Layout.compute([W('ALPHA', 982, 158)], { width: 1903, height: 1031 }), null);
  const l = Layout.compute([...base, W('Outfit', 910, 836)], { width: 1903, height: 1031 });
  assert.strictEqual(l.big.name.x, 835);
});

test('Layout: Squad-Namen links der Liste oder in falscher Höhe werden ignoriert', () => {
  const l = Layout.compute([...base, W('DELTA', 341, 219), W('ECHO', 1700, 600)], { width: 1903, height: 1031 });
  assert.deepStrictEqual(l.sides.map(s => s.label), ['BRAVO', 'CHARLIE', 'DELTA']);
});

test('textShare: Text vs. leere Fläche', () => {
  const w = 40, h = 40, data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) { data[i * 4] = 20; data[i * 4 + 1] = 40; data[i * 4 + 2] = 50; data[i * 4 + 3] = 255; }
  assert.ok(Layout.textShare({ data, width: w, height: h }, { x: 0, y: 0, w, h }) < 0.001);
  for (let i = 0; i < 200; i++) { data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = 240; }
  assert.ok(Layout.textShare({ data, width: w, height: h }, { x: 0, y: 0, w, h }) > 0.05);
});

test('Layout: Rückfall über die drei Squad-Beschriftungen (ohne Spaltenköpfe)', () => {
  const words = [W('ALPHA', 987, 160), W('BRAVOS..', 1184, 181), W('CHARLIE', 1355, 177), W('DELTAS...', 1539, 178), W('Outfit', 912, 836)];
  const l = Layout.compute(words, { width: 1903, height: 1031 });
  assert.strictEqual(l.via, 'squads');
  assert.ok(Math.abs(l.scale - 1) < 0.03);
  assert.ok(Math.abs(l.big.name.x - 835) <= 8, 'x ' + l.big.name.x);
  assert.ok(l.big.name.y <= 252 && l.big.name.y + l.big.name.h >= 700, JSON.stringify(l.big.name));
  assert.deepStrictEqual(l.sides.map(s => s.label), ['BRAVO', 'CHARLIE', 'DELTA']);
});

test('Layout: zwei Beschriftungen allein reichen nicht (mehrdeutig)', () => {
  assert.strictEqual(Layout.compute([W('BRAVO', 1187, 190), W('CHARLIE', 1358, 190)], { width: 1903, height: 1031 }), null);
});

test('Layout.detect: probiert weitere Suchläufe, bis Ankerwörter da sind', async () => {
  let calls = 0;
  const locate = async (region, f, psm) => { calls++; return calls < 2 ? [W('ALPHA', 987, 160)] : base; };
  const lay = await Layout.detect(locate, { width: 1903, height: 1031 });
  assert.strictEqual(calls, 2);
  assert.strictEqual(lay.sides.length, 3);
  assert.strictEqual(await Layout.detect(async () => [], { width: 1903, height: 1031 }), null);
});

// ---- Squad-Seite (eine breite Liste mit CLASS-Spalte) ----
const sqHead = [W('CLASS', 69, 7, 40), W('OUTFIT', 128, 7), W('NAME', 192, 7, 34), W('BR', 449, 7, 20), W('LOCATION', 484, 7, 70)];

test('Layout Squad-Seite: Kopf mit CLASS -> breite Namensspalte, keine Seiten-Squads', () => {
  const l = Layout.compute(sqHead, { width: 655, height: 596 });
  assert.strictEqual(l.page, 'squad');
  assert.strictEqual(l.via, 'header');
  assert.ok(Math.abs(l.scale - 1) < 0.01);
  assert.strictEqual(l.big.name.x, 188);
  assert.ok(l.big.name.w >= 240 && l.big.name.x + l.big.name.w <= 449, JSON.stringify(l.big.name));   // endet vor dem BR-Symbol
  assert.ok(l.big.tag.x < 128 && l.big.tag.x + l.big.tag.w <= 188, JSON.stringify(l.big.tag));
  assert.deepStrictEqual(l.sides, []);
});

test('Layout Squad-Seite: Seitentyp auch ohne CLASS-Wort (aus der Lage von NAME)', () => {
  const l = Layout.compute(sqHead.filter(w => w.text !== 'CLASS'), { width: 655, height: 596 });
  assert.strictEqual(l.page, 'squad');
  const p = Layout.compute(base.concat([W('NAME', 884, 194, 34)]), { width: 1903, height: 1031 });
  assert.strictEqual(p.page, 'platoon');
  assert.strictEqual(p.sides.length, 3);
});

test('Layout Squad-Seite: "INVITE TO SQUAD" unter der Liste begrenzt den Bereich', () => {
  const l = Layout.compute([...sqHead, W('INVITE', 50, 478, 50), W('SQUAD', 119, 478, 50)], { width: 655, height: 596 });
  assert.ok(l.big.name.y + l.big.name.h <= 478, JSON.stringify(l.big.name));
  // die Überschrift "ALPHA SQUAD" weit oben zählt nicht als Unterkante
  const m = Layout.compute([...sqHead, W('SQUAD', 119, 10, 50)], { width: 655, height: 596 });
  assert.ok(m.big.name.h > 400);
});

test('Layout Squad-Seite: Rückfall über [TAG]-Zeilen und Gruppenköpfe (ohne lesbare Spaltenköpfe)', () => {
  const words = [W('DIAMONDS', 75, 41, 80), W('[DWHQ]', 125, 76, 45), W('[DWHQ]', 125, 110, 45), W('[DWHQ]Mallory', 125, 144, 100),
    W('SPADES', 75, 176, 60), W('[DWHQ]', 125, 212, 45), W('[GNVS]Chaos', 132, 381, 90), W('INVITE', 50, 478, 50), W('SQUAD', 119, 478, 50)];
  const l = Layout.compute(words, { width: 655, height: 596 });
  assert.strictEqual(l.via, 'rows');
  assert.strictEqual(l.page, 'squad');
  assert.ok(Math.abs(l.scale - 1) < 0.06, 'Maßstab ' + l.scale);
  assert.ok(Math.abs(l.big.name.x - 188) <= 6, JSON.stringify(l.big.name));
  assert.ok(l.big.name.y <= 45 && l.big.name.y + l.big.name.h <= 478);
  // ein einzelnes Tag reicht nicht
  assert.strictEqual(Layout.compute([W('[DWHQ]', 125, 76, 45)], { width: 655, height: 596 }), null);
});

test('Layout.detect: erste Suchläufe nutzen das invertierte Bild; Squad-Seite beendet die Suche', async () => {
  const at = Layout.attemptsFor({ width: 1912, height: 1073 });
  assert.strictEqual(at[0].opts.mode, 'inv');
  assert.ok(at.some(a => a.opts.pad >= 40), 'Lauf mit Rand für Kopfzeilen am Bildrand fehlt');
  let calls = 0;
  const locate = async () => { calls++; return calls < 2 ? [] : sqHead; };
  const lay = await Layout.detect(locate, { width: 655, height: 596 });
  assert.strictEqual(calls, 2);
  assert.strictEqual(lay.page, 'squad');
});
