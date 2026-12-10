'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { PNG } = require('pngjs');
const M = require('../renderer/minimap');

const load = n => { const p = PNG.sync.read(fs.readFileSync(path.join(__dirname, 'fixtures', n))); return { width: p.width, height: p.height, data: p.data }; };

// Echte Minimap-Ausschnitte aus dem Spiel (Screenshots von Flo, 1080p). Was dort sichtbar und lesbar ist, wird gefunden.
test('Minimap (echte Bilder): lesbare Squad-Blasen werden mit Nummer gefunden, der Wegpunkt-Stern nicht', () => {
  const a = M.findMembers(load('minimap1.png'));      // zwei Blasen (4 und 2) dicht beieinander, die 4 ist teils überdeckt
  assert.deepEqual(a.members.map(m => m.num), [2]);
  assert.ok(Math.abs(a.members[0].x - 93) < 2 && Math.abs(a.members[0].y - 159) < 2);
  assert.equal(a.unknown.length, 1, 'die überdeckte 4 bleibt als „unklar“ stehen');
  assert.ok(Math.abs(a.unknown[0].x - 83.5) < 3);

  const b = M.findMembers(load('minimap2.png'));      // die 5 liegt in einem etwas helleren Grünton (wird seit 4.9.3 mit erkannt)
  assert.deepEqual(b.members.map(m => m.num), [2, 5]);
  assert.ok(Math.abs(b.members[0].x - 69) < 2 && Math.abs(b.members[0].y - 175) < 2);

  const c = M.findMembers(load('minimap3.png'));      // ganz rausgezoomt, alles klumpt
  assert.deepEqual(c.members.map(m => m.num), [5]);
  assert.equal(c.unknown.length, 0, 'Stern und Stiel des Wegpunkts zählen nicht als Spieler');
});

test('Minimap: die gezeichneten Ziffernmuster allein (ohne die aus den Screenshots gelernten) lesen die echten 2 und 5 richtig', () => {
  for (const [f, nums] of [['minimap1.png', [2]], ['minimap2.png', [2, 5]], ['minimap3.png', [5]]]) {
    const r = M.findMembers(load(f), { learned: false });
    assert.deepEqual(r.members.map(m => m.num), nums, f);
  }
});

test('Minimap: Geschwindigkeit (260×255 Ausschnitt) unter 60 ms', () => {
  const img = load('minimap3.png');
  const t = Date.now();
  for (let i = 0; i < 10; i++) M.findMembers(img);
  assert.ok((Date.now() - t) / 10 < 60);
});

// Synthetische Karte: Blasen mit allen Ziffern im Muster-Stil (prüft Zuordnung, Trennung und zweistellige Nummern)
function blank(W, H) {
  const d = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) { d[i * 4] = 20; d[i * 4 + 1] = 40; d[i * 4 + 2] = 42; d[i * 4 + 3] = 255; }
  return { width: W, height: H, data: d };
}
function px(img, x, y, r, g, b) { if (x < 0 || y < 0 || x >= img.width || y >= img.height) return; const i = (y * img.width + x) * 4; img.data[i] = r; img.data[i + 1] = g; img.data[i + 2] = b; }
function bubble(img, cx, cy, text) {
  for (let y = -6; y <= 5; y++) for (let x = -7; x <= 7; x++) if ((x * x) / 52 + (y * y) / 33 <= 1) px(img, cx + x, cy + y, 50, 200, 0);
  const n = text.length, w0 = n * 6 - 1;
  for (let k = 0; k < n; k++) {
    const g = M.GLYPHS[text[k]];
    for (let y = 0; y < 7; y++) for (let x = 0; x < 5; x++) if (g[y][x] === '#') px(img, Math.round(cx - w0 / 2) + k * 6 + x, cy - 3 + y, 245, 250, 240);
  }
}
function star(img, cx, cy) {   // Wegpunkt: hellerer Stern + Stiel
  for (let y = -5; y <= 5; y++) for (let x = -5; x <= 5; x++) if (Math.abs(x) + Math.abs(y) <= 6) px(img, cx + x, cy + y, 100, 235, 55);
  for (let y = 6; y < 24; y++) for (let x = -1; x <= 1; x++) px(img, cx + x, cy + y, 100, 225, 55);
}

test('Minimap: Ziffern 1–9 und 10–12 in getrennten Blasen werden richtig gelesen, Wegpunkt-Stern wird ignoriert', () => {
  const img = blank(260, 255);
  const put = [[1, 30, 30], [2, 80, 30], [3, 130, 30], [4, 180, 30], [5, 230, 30], [6, 30, 90], [7, 80, 90], [8, 130, 90], [9, 180, 90], [10, 30, 150], [11, 90, 150], [12, 150, 150]];
  for (const [n, x, y] of put) bubble(img, x, y, String(n));
  star(img, 200, 160);
  const r = M.findMembers(img);
  const got = Object.fromEntries(r.members.map(m => [m.num, [Math.round(m.x), Math.round(m.y)]]));
  for (const [n, x, y] of put) {
    assert.ok(got[n], 'Nummer ' + n + ' gefunden');
    assert.ok(Math.abs(got[n][0] - x) <= 2 && Math.abs(got[n][1] - y) <= 2, 'Lage ' + n + ' ' + got[n]);
  }
  assert.equal(r.members.length, put.length, 'keine zusätzlichen Treffer (Stern)');
  assert.equal(r.unknown.length, 0);
});

test('Minimap: zwei Blasen nebeneinander (4 und 2) sind zwei Spieler, "1" und "2" mit Lücke ebenfalls', () => {
  const img = blank(120, 60);
  bubble(img, 40, 30, '4'); bubble(img, 56, 30, '2');
  const r = M.findMembers(img);
  assert.deepEqual(r.members.map(m => m.num), [2, 4]);
  const img2 = blank(120, 60);
  bubble(img2, 40, 30, '1'); bubble(img2, 60, 30, '2');
  assert.deepEqual(M.findMembers(img2).members.map(m => m.num), [1, 2]);
});

test('Minimap: grüne Fläche ohne lesbare Ziffer wird als „unklar“ gemeldet, leeres Bild liefert nichts', () => {
  const img = blank(120, 60);
  for (let y = 20; y < 32; y++) for (let x = 40; x < 53; x++) px(img, x, y, 50, 200, 0);
  const r = M.findMembers(img);
  assert.equal(r.members.length, 0);
  assert.equal(r.unknown.length, 1);
  const e = M.findMembers(blank(120, 60));
  assert.equal(e.members.length + e.unknown.length, 0);
});

test('Lage: Winkel (0 = oben, im Uhrzeigersinn) und Wörter', () => {
  assert.equal(Math.round(M.polar(0, -10).angle), 0);
  assert.equal(Math.round(M.polar(10, 0).angle), 90);
  assert.equal(Math.round(M.polar(0, 10).angle), 180);
  assert.equal(Math.round(M.polar(-10, 0).angle), 270);
  assert.equal(M.relWord(0), 'voraus'); assert.equal(M.relWord(90), 'rechts'); assert.equal(M.relWord(180), 'hinter dir'); assert.equal(M.relWord(270), 'links'); assert.equal(M.relWord(45), 'vorne rechts');
  assert.equal(M.cardinal(0), 'N'); assert.equal(M.cardinal(90), 'O'); assert.equal(M.cardinal(225), 'SW');
});

// OCR-Ausgaben der Squad-Liste, so wie Tesseract sie bei den drei Screenshots wirklich geliefert hat
test('Squad-Liste: Nummer und Name aus echten OCR-Zeilen, Kopfzeilen und Müll werden verworfen', () => {
  const s1 = ['IAMONDS', 'HY a', '3     Bjoerek', '6 [+] SigiS {x', '& SPADES', '2 (ii) Whltebedrd', '4 [#] MalloryKnoxx 4»', '@ HEARTS      ~', 'Cc + FUNGERA 4'];
  assert.deepEqual(M.parseSquadList(s1), [{ num: 3, raw: 'Bjoerek', yc: null }, { num: 6, raw: 'SigiS', yc: null }, { num: 2, raw: 'Whltebedrd', yc: null }, { num: 4, raw: 'MalloryKnoxx', yc: null }]);
  const s2 = ['4 DIAMONDS       :           :', '1 (iii) Yr Askiivs', '3     Bjoerek', '6 [+] SigiS &       y', '& SPADES', '2 (ii) Whltebedrd', '4 [+] MalloryKnoxx sal', '@ HEARTS               a', 'c G2) FIINQISAE RR'];
  assert.deepEqual(M.parseSquadList(s2).map(x => x.num), [1, 3, 6, 2, 4], 'die „4 DIAMONDS“-Kopfzeile ist kein Spieler');
  assert.equal(M.parseSquadList(s2)[0].raw, 'Askiivs');
  assert.deepEqual(M.parseSquadList([]), []);
  assert.deepEqual(M.parseSquadList(['13 Name', '0 Name']), [], 'Nummern nur 1–12');
});

// Kompassleiste über der Karte: echte Ausschnitte (Drehung 263° -> 271° zwischen den Bildern)
test('Drehung (echte Kompassleiste): Verschiebung zwischen zwei Screenshots wird gefunden, Vorzeichen und Größe stimmen', () => {
  const prof = k => M.stripProfile(load(`strip${k}.png`));
  const r = M.stripShift(prof(1), prof(2));
  assert.ok(r.ok && r.conf > 0.9, JSON.stringify(r));
  assert.ok(Math.abs(r.d + 32) < 1.5, 'Inhalt wandert 32 px nach links: ' + r.d);
  assert.ok(r.deg > 9.5 && r.deg < 13, 'ca. 11° nach rechts gedreht: ' + r.deg);
  const back = M.stripShift(prof(2), prof(1));
  assert.ok(back.deg < -9.5 && back.deg > -13, 'umgekehrt: nach links');
  const same = M.stripShift(prof(2), prof(2));
  assert.ok(same.ok && Math.abs(same.deg) < 0.05, 'gleiches Bild = keine Drehung');
});

test('Drehung: künstliche Leiste um 1–20 px verschoben, Teilpixel, unlesbar bei leerem Bild', () => {
  const W = 260, mk = off => { const a = new Float32Array(W); for (let x = 0; x < W; x++) { const u = x - off; if (u % 8 === 0) a[x] = 1; if (u % 64 === 0) a[x] = 3; if (u === 100) a[x] = 6; } return a; };
  for (const d of [-20, -7, -1, 3, 12, 20]) {
    const r = M.stripShift(mk(0), mk(d));
    assert.ok(r.ok && Math.abs(r.d - d) < 0.3, `d=${d}: ${JSON.stringify(r)}`);
  }
  const flat = new Float32Array(W);
  assert.equal(M.stripShift(flat, flat).ok, false);
});

test('Minimap: Screenshot mit anderem Grünton (39b54a) und schmalen Ziffern – 3, 4 und 7 werden gelesen', () => {
  const r = M.findMembers(load('minimap4.png'));
  assert.deepEqual(r.members.map(m => m.num), [3, 4, 7]);
  assert.equal(r.unknown.length, 0);
});
