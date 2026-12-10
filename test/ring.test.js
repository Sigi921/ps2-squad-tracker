'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');
const Ring = require('../renderer/ring');
const M = require('../renderer/minimap');
const { Radar } = require('../lib/radar');
const { readListRows } = require('../lib/listrows');

const load = n => PNG.sync.read(fs.readFileSync(path.join(__dirname, 'fixtures', n)));

test('Pfeilring: Einstellungen werden bereinigt', () => {
  const c = Ring.clean({ radius: 9999, size: 1, opacity: 5, who: 'x', nums: [3, 3, 99, 'a', 1], label: 'quatsch', color: 'rot', dx: -999 });
  assert.equal(c.radius, 300); assert.equal(c.size, 14); assert.equal(c.opacity, 1); assert.equal(c.who, 'all');
  assert.deepEqual(c.nums, [1, 3]); assert.equal(c.label, 'num'); assert.equal(c.color, '#4ed6e8'); assert.equal(c.dx, -300);
  assert.equal(Ring.clean({}).enabled, false);
  assert.equal(Ring.clean({ who: 'pick' }).who, 'pick');
});

test('Pfeilring: Anordnung – oben = vor dir, rechts = rechts, unten = hinter dir', () => {
  const rows = [
    { num: 1, name: 'A', state: 'live', angle: 0, dist: '50 m', rel: true },
    { num: 2, name: 'B', state: 'live', angle: 90, dist: '50 m', rel: true },
    { num: 3, name: 'C', state: 'live', angle: 180, dist: '50 m', rel: true },
    { num: 4, name: 'D', state: 'live', angle: 270, dist: '50 m', rel: true },
  ];
  const L = Ring.layout(rows, { radius: 100 });
  const at = n => L.arrows.find(a => a.num === n);
  assert.deepEqual([at(1).x, at(1).y].map(Math.round), [0, -100]);
  assert.deepEqual([at(2).x, at(2).y].map(Math.round), [100, 0]);
  assert.deepEqual([at(3).x, at(3).y].map(Math.round), [0, 100]);
  assert.deepEqual([at(4).x, at(4).y].map(Math.round), [-100, 0]);
});

test('Pfeilring: Auswahl, zuletzt gesehen, „bei dir“ und fehlende Blickrichtung', () => {
  const rows = [
    { num: 1, name: 'A', state: 'live', angle: 10, dist: '50 m', rel: true },
    { num: 2, name: 'B', state: 'last', angle: 100, dist: '60 m', rel: true },
    { num: 3, name: 'C', state: 'live', angle: 0, dist: 'bei dir', near: true, rel: true },
    { num: 4, name: 'D', state: 'none' },
    { num: 5, name: 'E', state: 'live', angle: 40, dist: '70 m', rel: false },
  ];
  const nums = (c) => { const L = Ring.layout(rows, c); return [L.arrows.map(a => a.num), L.near.map(a => a.num)]; };
  assert.deepEqual(nums({}), [[1, 2], [3]]);
  assert.deepEqual(nums({ stale: false }), [[1], [3]]);
  assert.deepEqual(nums({ who: 'pick', nums: [2, 3] }), [[2], [3]]);
  assert.deepEqual(nums({ who: 'pick', nums: [] }), [[], []]);
});

test('Pfeilring: Zeichnen läuft für alle Beschriftungen durch und malt etwas', () => {
  for (const label of ['arrow', 'num', 'name']) {
    const calls = [];
    const ctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : (...a) => { calls.push(k); }), set: (t, k, v) => { t[k] = v; return true; } });
    Ring.draw(ctx, { headingKnown: true, rows: [{ num: 2, name: 'Sigi9', state: 'live', angle: 45, dist: '90 m', rel: true }, { num: 3, name: 'M', state: 'live', angle: 0, dist: 'bei dir', near: true, rel: true }] }, { label, dist: true }, 380, 380);
    assert.ok(calls.includes('fill') && calls.includes('stroke'), label);
    assert.equal(calls.includes('fillText'), label !== 'arrow', label);
  }
});

test('Squad-Liste: Nummernspalte findet alle Zeilen, auch den gelben Gruppenführer', () => {
  const l = load('list4.png');
  const rows = M.findListNumbers({ w: l.width, h: l.height, data: l.data }, { k: 1 });
  assert.deepEqual(rows.map(r => r.num), [1, 2, 3, 4, 7, 5]);
  for (const [r, y] of rows.map((r, i) => [r, [52, 70, 88, 106, 124, 159][i]])) assert.ok(Math.abs(r.yc - y) <= 1.5, `${r.num}: ${r.yc}`);
});

test('Squad-Liste: zeilenweise OCR mit Zwischenspeicher; goldener Stern = Gruppenführer', async () => {
  const l = load('list4.png'), rgb = { w: l.width, h: l.height, data: new Uint8Array(l.data) };
  let calls = 0;
  const ocr = { recognize: async () => { calls++; return [{ text: 'Spieler' + calls, words: [{ text: 'Spieler' + calls, bbox: { x0: 20, y0: 10, x1: 100, y1: 40 } }] }]; } };
  const state = new Map();
  const a = await readListRows(rgb, ocr, { k: 1, scale: 3, state });
  assert.equal(a.lines.length, 6); assert.equal(calls, 6);
  assert.deepEqual(a.leaders, [1], 'nur Zeile 1 trägt den goldenen Stern (der gelbe Pfeil in Zeile 7 zählt nicht)');
  assert.ok(a.lines.every(x => /^\d+ Spieler\d+$/.test(x.text)));
  const b = await readListRows(rgb, ocr, { k: 1, scale: 3, state });
  assert.equal(calls, 6, 'unveränderte Zeilen werden nicht noch einmal gelesen');
  assert.equal(b.lines.length, 6);
});

test('Gruppenführer: goldener Stern auf der Karte wird dem Listeneintrag mit Stern zugeordnet', () => {
  const m = load('minimap4.png');
  const stars = M.findStars({ width: m.width, height: m.height, data: m.data });
  assert.equal(stars.length, 1);
  assert.deepEqual([Math.round(stars[0].x), Math.round(stars[0].y)], [162, 7]);
  const r = new Radar({ getNames: () => [], getSelf: () => null });
  r.configure({ rotates: false });
  r.setList([{ text: '1 Wh1tebe4rd', bbox: { x0: 0, y0: 40, x1: 10, y1: 60 } }, { text: '3 Mallory', bbox: { x0: 0, y0: 80, x1: 10, y1: 100 } }], { h: 200, leaders: [1], authoritative: true });
  r.setHeading(0);
  const res = M.findMembers({ width: m.width, height: m.height, data: m.data });
  r.setMap({ w: m.width, h: m.height, members: res.members, unknown: res.unknown, stars });
  const row = r.rows().rows.find(x => x.num === 1);
  assert.equal(row.state, 'live');
  assert.ok(Math.abs(row.angle - 14) <= 2, 'Stern liegt 31 px rechts und 120 px über der Mitte (≈ 14°): ' + row.angle);
  // trägt kein Eintrag den Stern, wird er nicht zugeordnet
  const r2 = new Radar({ getNames: () => [], getSelf: () => null });
  r2.setList([{ text: '1 Wh1tebe4rd', bbox: { x0: 0, y0: 40, x1: 10, y1: 60 } }], { h: 200, leaders: [] });
  r2.setMap({ w: m.width, h: m.height, members: [], unknown: [], stars });
  assert.equal(r2.rows().rows[0].state, 'none');
});

test('Squad-Liste: wer in drei Durchläufen fehlt, hat das Squad verlassen (zeilenweise gelesene Liste ist vollständig)', () => {
  const r = new Radar({ getNames: () => [], getSelf: () => null });
  const line = (n, y) => ({ text: `${n} Spieler${n}`, bbox: { x0: 0, y0: y, x1: 10, y1: y + 10 } });
  r.setList([line(1, 10), line(2, 30), line(3, 50)], { h: 100, authoritative: true });
  assert.equal(r.rows().rows.length, 3);
  for (let i = 0; i < 2; i++) r.setList([line(1, 10), line(3, 30)], { h: 100, authoritative: true });
  assert.equal(r.rows().rows.length, 3, 'noch nicht');
  r.setList([line(1, 10), line(3, 30)], { h: 100, authoritative: true });
  assert.deepEqual(r.rows().rows.map(x => x.num), [1, 3]);
  r.setList([line(1, 10), line(3, 30), line(2, 50)], { h: 100, authoritative: true });
  assert.deepEqual(r.rows().rows.map(x => x.num), [1, 2, 3], 'Neuzugang erscheint sofort');
  // Zeilenlage folgt der Liste
  assert.equal(r.rows().rows.find(x => x.num === 3).y, 0.35);
});
