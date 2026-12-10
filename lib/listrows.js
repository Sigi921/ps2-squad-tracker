'use strict';
// Squad-Liste Zeile für Zeile lesen. Die Nummernspalte (jede Zeile beginnt mit einer Ziffer) liefert Nummer und Höhe jeder Zeile,
// auch wenn die Liste durch Beitritte/Abgänge wächst, schrumpft oder sich verschiebt und auch bei gelb markiertem Gruppenführer.
// Nur der Name daneben geht an die OCR (eine Zeile pro Aufruf, Modus 7). Ändert sich eine Zeile nicht, wird das alte Ergebnis wiederverwendet.

const { encodePng } = require('./pngenc');
const Minimap = require('../renderer/minimap');

const HEADERS = /^(diamonds?|spades?|hearts?|clubs?|squad|alpha|bravo|charlie|delta|echo|foxtrot|golf|hotel)$/i;

function grayRowPng(rgb, x0, x1, y0, y1, sc) {
  const pad = 12, cw = x1 - x0 + 1, ch = y1 - y0 + 1, w = cw * sc + pad * 2, h = ch * sc + pad * 2;
  const pix = Buffer.alloc(w * h * 4);
  const sig = new Uint8Array(24 * 3), cnt = new Uint16Array(24 * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = Math.min(rgb.w - 1, Math.max(0, Math.floor((x - pad) / sc) + x0)), sy = Math.min(rgb.h - 1, Math.max(0, Math.floor((y - pad) / sc) + y0));
    const a = (sy * rgb.w + sx) * 4;
    const l = 0.299 * rgb.data[a] + 0.587 * rgb.data[a + 1] + 0.114 * rgb.data[a + 2];
    const v = Math.max(0, Math.min(255, (l - 128) * 1.4 + 128)), k = (y * w + x) * 4;
    pix[k] = pix[k + 1] = pix[k + 2] = v; pix[k + 3] = 255;
    if (x >= pad && y >= pad && x < w - pad && y < h - pad) {
      const g = Math.min(2, Math.floor((y - pad) * 3 / (ch * sc))) * 24 + Math.min(23, Math.floor((x - pad) * 24 / (cw * sc)));
      sig[g] += l; cnt[g]++;
    }
  }
  for (let i = 0; i < sig.length; i++) sig[i] = cnt[i] ? sig[i] / cnt[i] : 0;
  return { buf: encodePng(w, h, pix), sig, w, h, pad };
}

const sameSig = (a, b) => { if (!a || !b) return false; let d = 0; for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]); return d / a.length < 5; };

// rgb: { w, h, data } RGBA-Ausschnitt der Liste (Originalgröße); k: Größe gegenüber 1080p; scale: Maßstab der zurückgegebenen Boxen
// state: Map für den Zwischenspeicher (über Aufrufe hinweg behalten). Ergebnis: { lines, rows } – lines wie die OCR-Zeilen der alten Liste.
async function readListRows(rgb, ocr, { k = 1, scale = 3, state = new Map(), rows = null } = {}) {
  const found = rows || Minimap.findListNumbers(rgb, { k });
  const sc = Math.max(2, Math.round(4 / k));
  const lines = [], seen = new Set();
  for (const r of found) {
    const x0 = Math.round(rgb.w * 0.27), x1 = rgb.w - 1;
    const y0 = Math.max(0, Math.round(r.yc - 9 * k)), y1 = Math.min(rgb.h - 1, Math.round(r.yc + 9 * k));
    if (y1 - y0 < 6 || x1 - x0 < 10) continue;
    const img = grayRowPng(rgb, x0, x1, y0, y1, sc);
    let hit = state.get(r.num);
    if (!(hit && Math.abs(hit.yc - r.yc) < 4 * k && sameSig(hit.sig, img.sig))) {
      const out = await ocr.recognize(img.buf, { psm: '7', whitelist: '' });
      const words = [];
      let text = '';
      for (const l of out || []) {
        text += (text ? ' ' : '') + String(l.text || '').trim();
        for (const w of l.words || []) if (w && w.bbox) words.push({ text: w.text, conf: w.conf, bbox: { x0: ((w.bbox.x0 - img.pad) / sc + x0) * scale, x1: ((w.bbox.x1 - img.pad) / sc + x0) * scale, y0: ((w.bbox.y0 - img.pad) / sc + y0) * scale, y1: ((w.bbox.y1 - img.pad) / sc + y0) * scale } });
      }
      hit = { yc: r.yc, sig: img.sig, text, words };
      state.set(r.num, hit);
    } else hit.yc = r.yc;
    seen.add(r.num);
    const clean = hit.text.split(/\s+/).filter(t => t.replace(/[^A-Za-z0-9]/g, '').length >= 3 && !HEADERS.test(t.replace(/[^A-Za-z]/g, '')));
    if (!clean.length) continue;          // Überschrift oder Symbol statt eines Namens
    lines.push({ text: r.num + ' ' + hit.text, bbox: { x0: x0 * scale, x1: x1 * scale, y0: (r.yc - 7 * k) * scale, y1: (r.yc + 7 * k) * scale }, words: hit.words });
  }
  for (const n of [...state.keys()]) if (!seen.has(n)) state.delete(n);
  return { lines, rows: found, leaders: leaderNums(rgb, found, k, lines) };
}

// Der Gruppenführer trägt in der Liste einen goldenen Stern links vom Namen (gelbe Pfeile/Symbole weiter rechts zählen nicht)
function leaderNums(rgb, rows, k, lines) {
  const out = [], have = new Set(lines.map(l => parseInt(l.text, 10)));
  const xa = Math.round(rgb.w * 0.27), xb = Math.round(rgb.w * 0.43);
  for (const r of rows) {
    if (!have.has(r.num)) continue;
    let n = 0;
    for (let y = Math.max(0, Math.round(r.yc - 8 * k)); y <= Math.min(rgb.h - 1, Math.round(r.yc + 8 * k)); y++) {
      for (let x = xa; x <= Math.min(rgb.w - 1, xb); x++) {
        const i = (y * rgb.w + x) * 4, c = Minimap.hsv(rgb.data[i], rgb.data[i + 1], rgb.data[i + 2]);
        if (c.h >= 36 && c.h <= 62 && c.s >= 0.5 && c.v >= 0.7) n++;
      }
    }
    if (n >= 12 * k * k) out.push(r.num);
  }
  return out;
}

module.exports = { readListRows, leaderNums };
