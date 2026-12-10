'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');
const M = require('../renderer/minimap');
const { Compass, diff } = require('../lib/compass');
const { Radar } = require('../lib/radar');

const load = n => PNG.sync.read(fs.readFileSync(path.join(__dirname, 'fixtures', n)));
const labelsOf = k => M.stripLabels(load(`strip${k}.png`));

test('Kompassleiste (echte Ausschnitte): Beschriftungen, Größe (N/O/S/W oder NO/…), breites W', () => {
  const a = labelsOf(1).labels, b = labelsOf(2).labels, c = labelsOf(3).labels;
  assert.deepEqual(a.map(l => [Math.round(l.x), l.type, l.wide]), [[22, 'inter', false], [149, 'card', true]], 'SW klein, W groß und breit');
  assert.deepEqual(b.slice(0, 1).map(l => [Math.round(l.x), l.type, l.wide]), [[117, 'card', true]]);
  assert.deepEqual(c.map(l => [Math.round(l.x), l.type, l.wide]), [[48, 'card', false], [176, 'inter', false]], 'N groß (nicht breit), NO klein');
});

test('Blickrichtung: aus dem breiten W (Bild 1: ≈263°, Bild 2: ≈274°, 11° gedreht) – SW im selben Bild liefert dasselbe', () => {
  const s1 = labelsOf(1), s2 = labelsOf(2);
  const c = new Compass();
  let r = c.update({ turn: 0, ok: true, labels: s1.labels, W: s1.W });
  assert.ok(r.known && Math.abs(r.deg - 262.9) < 1.5 && r.name === 'W', JSON.stringify(r));
  r = c.update({ turn: 11.5, ok: true, labels: s2.labels, W: s2.W });
  assert.ok(Math.abs(r.deg - 273.8) < 1.5, JSON.stringify(r));
});

test('Blickrichtung: Startwert von Hand (±20°) + Beschriftungen N und NO ergeben genau 29°', () => {
  const s3 = labelsOf(3);
  const c = new Compass(); c.anchor(10);
  const r = c.update({ turn: 0, ok: true, labels: s3.labels, W: s3.W });
  assert.ok(diff(r.deg, 29) < 1.5, JSON.stringify(r));
  // der Startwert darf bei großen Buchstaben (N/O/S/W, 90° Abstand) um bis zu ±30°, bei kleinen (NO/…, 45° Abstand) um ±20° danebenliegen
  const near = new Compass(); near.anchor(12);
  assert.ok(diff(near.update({ turn: 0, ok: true, labels: s3.labels.filter(l => l.type === 'inter'), W: s3.W }).deg, 28.8) < 1.5);
  const far = new Compass(); far.anchor(60);
  assert.ok(diff(far.update({ turn: 0, ok: true, labels: s3.labels.filter(l => l.type === 'inter'), W: s3.W }).deg, 60) < 1e-9, 'zu weit weg (>20°): rastet nicht ein');
});

test('Blickrichtung: Drehung wird weitergerechnet, ohne gültige Messung nicht; ohne Startwert unbekannt', () => {
  const c = new Compass();
  assert.strictEqual(c.update({ turn: 0, ok: true, labels: [], W: 258 }).known, false);
  c.anchor(90);
  assert.ok(diff(c.update({ turn: 30, ok: true, labels: [], W: 258 }).deg, 120) < 1e-9);
  assert.ok(diff(c.update({ turn: 60, ok: false, labels: [], W: 258 }).deg, 120) < 1e-9, 'ungültige Messung zählt nicht');
  assert.ok(diff(c.update({ turn: -40, ok: true, labels: [], W: 258 }).deg, 20) < 1e-9, 'Sprung der Summe: 60 -> -40 = −100°');
});

test('Blickrichtung: widerspricht ein W der laufenden Schätzung, wird erst nach 5 gleichen Bildern umgestellt', () => {
  const s1 = labelsOf(1);
  const c = new Compass(); c.anchor(100);
  for (let i = 0; i < 4; i++) assert.ok(diff(c.update({ turn: 0, ok: true, labels: s1.labels, W: s1.W }).deg, 100) < 1e-9);
  const r = c.update({ turn: 0, ok: true, labels: s1.labels, W: s1.W });
  assert.ok(diff(r.deg, 262.9) < 1.5, JSON.stringify(r));
});

test('Radar: Karte fest nach Norden – Pfeil = Richtung der Blase minus Blickrichtung (Beispiel: Blase im Osten)', () => {
  let t = 1000;
  const r = new Radar({ getNames: () => [], getSelf: () => null, now: () => t });
  r.configure({ mapMeters: 1000, rotates: false, selfNum: 0 });
  r.setList(['2 Alpha']);
  r.setMap({ w: 260, h: 260, members: [{ num: 2, x: 130 + 50, y: 130 }], unknown: [] });   // 50 px rechts von dir (Osten)
  const row = h => { r.setHeading(h); return r.rows().rows[0]; };
  let x = row(0);   assert.strictEqual(x.angle, 90, 'Norden: Blase rechts'); assert.strictEqual(x.word, 'rechts');
  x = row(90);      assert.strictEqual(x.angle, 0, 'Osten: Blase voraus'); assert.strictEqual(x.word, 'voraus');
  x = row(270);     assert.strictEqual(x.angle, 180, 'Westen: Blase hinten'); assert.match(x.word, /hinter/);
  x = row(180);     assert.strictEqual(x.angle, 270, 'Süden: Blase links');
  t += 20000;       // alte Sichtung: die Richtung folgt trotzdem deinem Blick (Position ist absolut)
  x = row(0); assert.strictEqual(x.state, 'last'); assert.strictEqual(x.angle, 90);
  x = row(90); assert.strictEqual(x.angle, 0);
  r.setHeading(null);
  x = r.rows().rows[0]; assert.strictEqual(x.rel, false, 'ohne Kompass: Himmelsrichtung statt relativ'); assert.strictEqual(r.rows().headingKnown, false);
});

test('Squad-Liste: Zeilenlage (OCR-Boxen) und Farbton der Namen werden je Nummer gemerkt', () => {
  const r = new Radar({ getNames: () => [], getSelf: () => null });
  r.setList([{ text: '1 (ii) Askii', bbox: { x0: 0, y0: 40, x1: 100, y1: 60 } }, { text: '3 Bjoerek', bbox: { x0: 0, y0: 80, x1: 100, y1: 100 } }], { h: 200, hues: { 1: 120, 3: 124 } });
  const rows = r.rows().rows;
  assert.deepEqual(rows.map(x => [x.num, x.y]), [[1, 0.25], [3, 0.45]]);
  assert.deepEqual(r.hues(), [120], 'ähnliche Farbtöne werden zusammengefasst');
  r.setList([{ text: '5 Gelbi', bbox: { x0: 0, y0: 0, x1: 1, y1: 20 } }], { h: 200, hues: { 5: 53 } });
  assert.deepEqual(r.hues(), [120], 'eine einzelne abweichende Zeile (eigener, gelb markierter Eintrag) zählt nicht');
  r.setList([{ text: '6 Gelbo', bbox: { x0: 0, y0: 20, x1: 1, y1: 40 } }], { h: 200, hues: { 6: 52 } });
  assert.deepEqual(r.hues(), [50, 120], 'zwei Zeilen in der Farbe zählen');
});

test('Farbe der Blasen aus der Spielerliste: gelbe/blaue/orange Blasen werden genauso gefunden wie grüne (echte Karten, Grün umgefärbt)', () => {
  const recolor = (img, rgb) => {
    const o = { width: img.width, height: img.height, data: Uint8ClampedArray.from(img.data) }, d = o.data;
    for (let i = 0; i < d.length; i += 4) { const r = d[i], g = d[i + 1], b = d[i + 2]; if (g >= 150 && r <= 92 && b <= 55 && g - r >= 75) { d[i] = rgb[0]; d[i + 1] = rgb[1]; d[i + 2] = rgb[2]; } }
    return o;
  };
  for (const n of ['minimap1.png', 'minimap2.png', 'minimap3.png']) {
    const img = load(n), base = M.findMembers(img).members.map(m => m.num).join(',');
    assert.ok(base);
    for (const rgb of [[230, 205, 0], [30, 110, 255], [255, 140, 0]]) {
      const hue = M.colorHue(rgb);
      assert.strictEqual(M.findMembers(recolor(img, rgb), { hues: [hue] }).members.map(m => m.num).join(','), base, `${n} ${rgb}`);
      assert.strictEqual(M.findMembers(recolor(img, rgb)).members.length, 0, 'ohne Farbvorgabe wird nichts gefunden');
    }
  }
  assert.strictEqual(M.colorHue([255, 255, 255]), null, 'weißer Name = keine Farbe');
  assert.strictEqual(M.colorHue([130, 130, 135]), null);
});

test('Kompassleiste: das N wird an den zwei Außenstrichen erkannt und rastet die Blickrichtung ein (auch bei hellem grauem Hintergrund)', () => {
  for (const [k, deg, tol] of [[3, 29, 3], [4, 22.3, 3]]) {
    const L = labelsOf(k);
    assert.deepEqual(L.labels.map(l => l.glyph), [ 'N', null ], `strip${k}`);
    const c = new Compass();
    const r = c.update({ turn: 0, ok: false, labels: L.labels, W: L.W });
    assert.ok(r.known && Math.abs(r.deg - deg) <= tol, `strip${k}: ${r.deg}`);
  }
  assert.deepEqual(labelsOf(1).labels.map(l => l.glyph), [null, 'W']);
});

test('Squad-Liste: fehlende Nummern (von der OCR verschluckt) liest der eigene Ziffernleser aus dem Farbbild', () => {
  const { withNumbers } = require('../lib/listcolor');
  const png = PNG.sync.read(fs.readFileSync(path.join(__dirname, 'fixtures', 'list4.png')));
  const rgb = { w: png.width, h: png.height, data: new Uint8Array(png.data) };
  const row = yc => ({ text: 'Name', bbox: { x0: 100, y0: (yc - 6) * 3, x1: 400, y1: (yc + 6) * 3 } });
  const out = withNumbers([row(70), row(88), row(106), row(124), row(158)], rgb, 3).map(l => l.text.split(' ')[0]);
  assert.deepEqual(out, ['2', '3', '4', '7', '5']);
  assert.equal(withNumbers([{ text: '9 Fertig', bbox: { x0: 0, y0: 0, x1: 10, y1: 10 } }], rgb, 3)[0].text, '9 Fertig', 'vorhandene Nummer bleibt');
});
