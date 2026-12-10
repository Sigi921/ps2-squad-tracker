// Bildaufbereitung für die OCR (reine Funktionen, läuft im Renderer UND in Node-Tests).
// Alle Bilder: { data: Uint8ClampedArray|Uint8Array (RGBA), width, height }
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Prep = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function crop(img, x, y, w, h) {
    x = Math.max(0, Math.floor(x)); y = Math.max(0, Math.floor(y));
    w = Math.min(img.width - x, Math.floor(w)); h = Math.min(img.height - y, Math.floor(h));
    const out = new Uint8ClampedArray(w * h * 4);
    for (let j = 0; j < h; j++) {
      const s = ((y + j) * img.width + x) * 4;
      out.set(img.data.subarray(s, s + w * 4), j * w * 4);
    }
    return { data: out, width: w, height: h };
  }

  // bilineare Vergrößerung
  function scale(img, f) {
    const w = Math.round(img.width * f), h = Math.round(img.height * f);
    const out = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      const sy = Math.min(img.height - 1, Math.max(0, (y + 0.5) / f - 0.5));
      const y0 = Math.floor(sy), y1 = Math.min(img.height - 1, y0 + 1), fy = sy - y0;
      for (let x = 0; x < w; x++) {
        const sx = Math.min(img.width - 1, Math.max(0, (x + 0.5) / f - 0.5));
        const x0 = Math.floor(sx), x1 = Math.min(img.width - 1, x0 + 1), fx = sx - x0;
        for (let c = 0; c < 4; c++) {
          const a = img.data[(y0 * img.width + x0) * 4 + c], b = img.data[(y0 * img.width + x1) * 4 + c];
          const d = img.data[(y1 * img.width + x0) * 4 + c], e = img.data[(y1 * img.width + x1) * 4 + c];
          out[(y * w + x) * 4 + c] = (a * (1 - fx) + b * fx) * (1 - fy) + (d * (1 - fx) + e * fx) * fy;
        }
      }
    }
    return { data: out, width: w, height: h };
  }

  function gray(img) {
    const n = img.width * img.height, g = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      g[i] = Math.round(0.299 * img.data[i * 4] + 0.587 * img.data[i * 4 + 1] + 0.114 * img.data[i * 4 + 2]);
    }
    return g;
  }

  // Kontrast strecken (1 % Ausreißer abschneiden)
  function autocontrast(g, cut = 0.01) {
    const hist = new Uint32Array(256);
    for (let i = 0; i < g.length; i++) hist[g[i]]++;
    const lim = g.length * cut;
    let lo = 0, hi = 255, acc = 0;
    for (; lo < 255; lo++) { acc += hist[lo]; if (acc > lim) break; }
    acc = 0;
    for (; hi > 0; hi--) { acc += hist[hi]; if (acc > lim) break; }
    if (hi <= lo) return g;
    const out = new Uint8Array(g.length), r = 255 / (hi - lo);
    for (let i = 0; i < g.length; i++) out[i] = Math.max(0, Math.min(255, (g[i] - lo) * r));
    return out;
  }

  function toImage(bin, w, h) {
    const out = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < bin.length; i++) {
      out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = bin[i];
      out[i * 4 + 3] = 255;
    }
    return { data: out, width: w, height: h };
  }

  // Heller Text -> schwarz auf weiß. mode 'gray' (Schwelle) oder 'yellow' (gelbe Leader-Namen).
  function binarize(img, mode, thr) {
    const n = img.width * img.height, bin = new Uint8Array(n);
    if (mode === 'yellow') {
      for (let i = 0; i < n; i++) {
        const r = img.data[i * 4], g = img.data[i * 4 + 1], b = img.data[i * 4 + 2];
        bin[i] = (r > 170 && g > 130 && b < 130 && r - b > 70) ? 0 : 255;
      }
    } else {
      const g = autocontrast(gray(img));
      for (let i = 0; i < n; i++) bin[i] = g[i] > thr ? 0 : 255;
    }
    return toImage(bin, img.width, img.height);
  }

  // Weißen Rand ergänzen (hilft tesseract)
  function pad(img, p) {
    const w = img.width + 2 * p, h = img.height + 2 * p;
    const out = new Uint8ClampedArray(w * h * 4).fill(255);
    for (let y = 0; y < img.height; y++) {
      out.set(img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4), ((y + p) * w + p) * 4);
    }
    return { data: out, width: w, height: h };
  }

  // Invertiertes Graubild (dunkler Text auf hellem Grund) – darauf findet die OCR die kleinen, dunklen Spaltenköpfe
  // viel zuverlässiger als auf dem Farbbild. boost > 1 hebt dunklen/schwachen Text stärker an.
  function invert(img, boost = 1.5) {
    const g = autocontrast(gray(img));
    const out = new Uint8Array(g.length);
    for (let i = 0; i < g.length; i++) out[i] = 255 - Math.min(255, g[i] * boost);
    return toImage(out, img.width, img.height);
  }

  // Bild für die Ankersuche (Spaltenköpfe, Squad-Beschriftungen, Outfit-Tags):
  // opts.mode 'inv' (invertiert, optional mit weißem Rand opts.pad – nötig, wenn die Kopfzeile am Bildrand klebt)
  // oder 'color' (Farbbild ohne Rand). Ergebnis: { image, pad }
  function locateImage(img, region, factor, opts = {}) {
    const big = scale(crop(img, region.x, region.y, region.w, region.h), factor);
    if (opts.mode === 'inv') {
      const inv = invert(big, opts.boost || 1.5);
      const p = opts.pad || 0;
      return { image: p ? pad(inv, p) : inv, pad: p };
    }
    return { image: big, pad: 0 };
  }

  const VARIANTS = [
    { id: 'g110', mode: 'gray', thr: 110 },
    { id: 'g130', mode: 'gray', thr: 130 },
    { id: 'g150', mode: 'gray', thr: 150 },
  ];

  // Region (Originalkoordinaten) -> Liste vorbereiteter Bilder
  function variants(img, region, factor = 4, padPx = 20) {
    const c = crop(img, region.x, region.y, region.w, region.h);
    const s = scale(c, factor);
    return VARIANTS.map(v => ({ id: v.id, factor, pad: padPx, image: pad(binarize(s, v.mode, v.thr), padPx) }));
  }

  return { crop, scale, gray, autocontrast, binarize, pad, invert, locateImage, variants, VARIANTS };
});
