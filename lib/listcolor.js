'use strict';
// Farbton der Spielernamen in der Squad-Liste. Die Blasen auf der Minimap haben dieselbe Farbe wie der Name,
// deshalb wird sie von dort gelesen (auch wenn man in ein anderes Squad wechselt und sich die Farbe ändert).

const Minimap = require('../renderer/minimap');

// lines: OCR-Zeilen { text, bbox, words:[{text,bbox}] } im Maßstab `scale` (OCR-Bild = Ausschnitt × scale)
// rgb: { w, h, data } RGBA-Ausschnitt der Liste in Originalgröße. Ergebnis: { Nummer: Farbton in Grad | null (weiß/grau) }
function listHues(lines, rgb, scale) {
  const out = {};
  if (!rgb || !rgb.data || !rgb.w || !rgb.h) return out;
  const k = Number(scale) > 0 ? Number(scale) : 1;
  for (const line of lines || []) {
    const e = Minimap.parseSquadList([line])[0];
    if (!e) continue;
    const words = (line.words || []).filter(w => w && w.bbox && String(w.text || '').replace(/[^A-Za-z0-9_]/g, '') === e.raw);
    const w = words[0];
    if (!w) continue;
    const x0 = Math.max(0, Math.floor(w.bbox.x0 / k)), x1 = Math.min(rgb.w - 1, Math.ceil(w.bbox.x1 / k));
    const y0 = Math.max(0, Math.floor(w.bbox.y0 / k)), y1 = Math.min(rgb.h - 1, Math.ceil(w.bbox.y1 / k));
    if (x1 < x0 || y1 < y0) continue;
    let mx = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const i = (y * rgb.w + x) * 4; mx = Math.max(mx, rgb.data[i], rgb.data[i + 1], rgb.data[i + 2]); }
    if (mx < 140) { out[e.num] = null; continue; }
    let r = 0, g = 0, b = 0, n = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = (y * rgb.w + x) * 4;
      if (Math.max(rgb.data[i], rgb.data[i + 1], rgb.data[i + 2]) >= 0.8 * mx) { r += rgb.data[i]; g += rgb.data[i + 1]; b += rgb.data[i + 2]; n++; }
    }
    out[e.num] = n ? Minimap.colorHue([r / n, g / n, b / n]) : null;
  }
  return out;
}

// Die OCR verschluckt die kleinen Nummern links neben den Namen oft. Fehlt in einer Zeile die Nummer, wird sie mit dem eigenen
// Ziffernleser aus dem Farbbild gelesen und der Zeile vorangestellt. Gibt neue Zeilen { text, bbox, words } zurück.
function withNumbers(lines, rgb, scale) {
  const k = Number(scale) > 0 ? Number(scale) : 1;
  return (lines || []).map(line => {
    if (!line || !line.bbox || !rgb || !rgb.data) return line;
    if (Minimap.parseSquadList([line]).length) return line;
    const yc = (line.bbox.y0 + line.bbox.y1) / 2 / k;
    let r = null;
    try { r = Minimap.readListNumber(rgb, yc); } catch (_) { /* nur ein Zusatz */ }
    return r ? { ...line, text: r.num + ' ' + String(line.text || '') } : line;
  });
}

module.exports = { listHues, withNumbers };
