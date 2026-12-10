// Minimap lesen: grüne Squad-Blasen mit Nummer finden, Ziffern per Mustervergleich lesen, Squad-Liste auswerten.
// Reine Bildverarbeitung ohne OCR für die Blasen (die Ziffern sind nur ca. 5×7 Pixel groß, dafür ist OCR zu unsicher).
// UMD: läuft im Erkennungs-Fenster (Browser) und in Node (Hauptprozess + Tests).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Minimap = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------------------------------------------------------------- Ziffern (5 Spalten × 7 Zeilen)
  const GLYPHS = {
    0: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
    1: ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
    2: ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
    3: ['.###.', '#...#', '....#', '..##.', '....#', '#...#', '.###.'],
    4: ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
    5: ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
    6: ['..##.', '.#...', '#....', '####.', '#...#', '#...#', '.###.'],
    7: ['#####', '....#', '...#.', '..#..', '..#..', '.#...', '.#...'],
    8: ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
    9: ['.###.', '#...#', '#...#', '.####', '....#', '...#.', '.##..'],
  };
  const GW = 5, GH = 7;

  // Echte Ziffern aus Screenshots (gemessen, 5×7, ' ' 0 · '.' 0,25 · '+' 0,55 · '#' 1) – ergänzen die gezeichneten Muster
  const LEARNED = {
    2: [['++###', '#+ +#', '.  +#', '  +##', '#+.  ', '#+   ', '#####'], [' ##+ ', '#+ #+', '+  ++', '  .#.', '.#+  ', '#.   ', '####.']],
    5: [['.###.', '.#   ', '.#+. ', ' ..#+', '   .#', '+# +#', ' ### ']],
    // aus einem Screenshot mit etwas anderem Grünton und schmalen Ziffern (4 px breit)
    3: [['+##+ ', '#++#.', '. .#.', '.###.', '  .#.', '#. #+', '####.']],
    4: [['+#++#', '##++#', '#+ +#', '##+##', '#####', '   +#', '   ++']],
    1: [['##+  ', '..+  ', '  +  ', '  +. ', '  +  ', '.+++.', '#####']],     // „1“ der Squad-Liste (mit Fuß)
    7: [['#####', '  .+#', '  +##', ' .++.', ' .++ ', '.+#. ', '.++  ']],
  };
  const gridOf = rows => { const g = new Float32Array(GW * GH); for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) g[y * GW + x] = { '#': 1, '+': 0.55, '.': 0.25, ' ': 0 }[rows[y][x]]; return g; };

  function blur(g) {
    const b = new Float32Array(GW * GH);
    for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
      let s = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= GW || yy >= GH) continue;
        const w = (dx === 0 ? 2 : 1) * (dy === 0 ? 2 : 1);
        s += g[yy * GW + xx] * w; n += w;
      }
      b[y * GW + x] = s / n;
    }
    return b;
  }
  function shiftX(g, k) {
    const o = new Float32Array(GW * GH);
    for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) { const sx = x - k; if (sx >= 0 && sx < GW) o[y * GW + x] = g[y * GW + sx]; }
    return o;
  }
  function normalize(v) {
    let m = 0; for (const a of v) m += a; m /= v.length;
    let n = 0; const o = new Float32Array(v.length);
    for (let i = 0; i < v.length; i++) { o[i] = v[i] - m; n += o[i] * o[i]; }
    n = Math.sqrt(n) || 1;
    for (let i = 0; i < o.length; i++) o[i] /= n;
    return o;
  }
  // Muster leicht weichzeichnen (die Ziffern im Spiel sind verwaschen); ±1 Spalte Versatz wird beim Vergleich toleriert
  const TEMPL = [];
  for (const d of Object.keys(GLYPHS)) {
    const rows = [GLYPHS[d].map(r => r), ...(LEARNED[d] || [])];
    rows.forEach((r, i) => {
      const base = blur(gridOf(r));
      for (const k of [-1, 0, 1]) TEMPL.push({ digit: Number(d), vec: normalize(shiftX(base, k)), learned: i > 0 });
    });
  }

  // Glyphen-Rahmen aus dem Weißanteil-Bild (0..1) auf 5×7 bringen und mit allen Ziffern vergleichen
  function classify(wh, W, box, useLearned = true) {
    const w = box.x1 - box.x0 + 1, h = box.y1 - box.y0 + 1;
    const nx = w >= 4 ? GW : w, ox = w >= 4 ? 0 : Math.floor((GW - w) / 2);
    const g = new Float32Array(GW * GH);
    for (let ty = 0; ty < GH; ty++) {
      const ya = box.y0 + Math.floor(ty * h / GH), yb = Math.max(ya, box.y0 + Math.ceil((ty + 1) * h / GH) - 1);
      for (let tx = 0; tx < nx; tx++) {
        const xa = box.x0 + Math.floor(tx * w / nx), xb = Math.max(xa, box.x0 + Math.ceil((tx + 1) * w / nx) - 1);
        let s = 0, n = 0;
        for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) { s += wh[y * W + x]; n++; }
        g[ty * GW + ox + tx] = n ? s / n : 0;
      }
    }
    const v = normalize(blur(g));
    const per = {};
    for (const t of TEMPL) {
      if (!useLearned && t.learned) continue;
      let s = 0;
      for (let i = 0; i < v.length; i++) s += v[i] * t.vec[i];
      if (per[t.digit] === undefined || s > per[t.digit]) per[t.digit] = s;
    }
    const ranked = Object.entries(per).map(([d, s]) => ({ digit: Number(d), score: s })).sort((a, b) => b.score - a.score);
    return { digit: ranked[0].digit, score: ranked[0].score, margin: ranked[0].score - ranked[1].score, grid: g, ranked };
  }

  // ---------------------------------------------------------------- Blasen finden
  // img: { width, height, data: RGBA } – nur der Ausschnitt der Minimap.
  // Squad-Blasen sind dunkelgrün (ca. 63,196,15) mit weißer Ziffer; der hellere Wegpunkt-Stern (ca. 100,235,55) zählt nicht.
  const DEF = { gMin: 150, rMax: 92, bMax: 55, dMin: 75, glyphMin: 90, minArea: 40, minScore: 0.55, minMargin: 0.1, maxNum: 12, enclose: 4, learned: true };

  // Farbton in Grad (0..360), Sättigung und Helligkeit (0..1)
  function hsv(r, g, b) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), dl = mx - mn;
    let h = 0;
    if (dl > 0) {
      if (mx === r) h = 60 * (((g - b) / dl) % 6);
      else if (mx === g) h = 60 * ((b - r) / dl + 2);
      else h = 60 * ((r - g) / dl + 4);
      if (h < 0) h += 360;
    }
    return { h, s: mx ? dl / mx : 0, v: mx / 255 };
  }
  function hueDiff(a, b) { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; }
  function hueMatch(r, g, b, hues, o) {
    if (Math.max(r, g, b) < 150) return false;
    const c = hsv(r, g, b);
    if (c.s < (o.hueSat || 0.8) || c.v < (o.hueVal || 0.6)) return false;
    for (const h of hues) if (hueDiff(c.h, h) <= (o.hueTol || 16)) return true;
    return false;
  }
  // Blasen-Grün in weiteren Tönen: Farbton 100–150°, kräftig und hell (Gelände ist bläulich/grau und fällt durch)
  function greenTone(r, g, b) {
    if (g < 150 || g > 215 || r > 92 || g - r < 70 || g - b < 55) return false;   // der hellere Wegpunkt-Stern (g ≈ 235) zählt nicht
    const c = hsv(r, g, b);
    return c.h >= 100 && c.h <= 150 && c.s >= 0.5 && c.v >= 0.6;
  }
  // Farbton (Grad) und Sättigung eines Farbwertes [r,g,b]; null, wenn farblos (weiß/grau)
  function colorHue(rgb) {
    if (!rgb) return null;
    const c = hsv(rgb[0], rgb[1], rgb[2]);
    return c.s >= 0.4 && c.v >= 0.5 ? Math.round(c.h) : null;
  }

  function findMembers(img, opts) {
    const o = { ...DEF, ...(opts || {}) };
    const W = img.width, H = img.height, d = img.data;
    const hues = o.hues && o.hues.length ? o.hues.map(h => Number(h)).filter(Number.isFinite) : null;   // weitere Farbtöne (Grad), aus der Spielerliste
    const G = new Uint8Array(W * H);          // Blasen-Grün
    const wh = new Float32Array(W * H);       // Weißanteil (Ziffern)
    for (let i = 0, j = 0; i < G.length; i++, j += 4) {
      const r = d[j], g = d[j + 1], b = d[j + 2];
      if (g >= o.gMin && r <= o.rMax && b <= o.bMax && g - r >= o.dMin) G[i] = 1;
      else if (greenTone(r, g, b)) G[i] = 1;       // etwas andere Grüntöne (z. B. 39b54a statt 32c800 je nach Spiel-/Bildschirmeinstellung)
      else if (hues && hueMatch(r, g, b, hues, o)) G[i] = 1;
      const mn = Math.min(r, g, b);
      wh[i] = mn <= 40 ? 0 : Math.min(1, (mn - 40) / 170);
    }

    // zusammenhängende grüne Flächen
    const lab = new Int32Array(W * H);
    const comps = [];
    for (let s = 0; s < G.length; s++) {
      if (!G[s] || lab[s]) continue;
      const id = comps.length + 1;
      const c = { id, x0: W, y0: H, x1: 0, y1: 0, area: 0 };
      const st = [s]; lab[s] = id;
      while (st.length) {
        const p = st.pop(), px = p % W, py = (p - px) / W;
        c.area++;
        if (px < c.x0) c.x0 = px; if (px > c.x1) c.x1 = px; if (py < c.y0) c.y0 = py; if (py > c.y1) c.y1 = py;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const x = px + dx, y = py + dy;
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          const q = y * W + x;
          if (G[q] && !lab[q]) { lab[q] = id; st.push(q); }
        }
      }
      comps.push(c);
    }
    // Blase: ca. 13×12 px; der Stiel des Wegpunkts (schmal und lang) und kleine Reste zählen nicht
    const bubbles = comps.filter(c => {
      const w = c.x1 - c.x0 + 1, h = c.y1 - c.y0 + 1;
      return c.area >= o.minArea && w >= 9 && h >= 8 && h / w <= 1.8;
    });

    // Ziffern-Pixel: hell und von Grün umschlossen (links/rechts/oben/unten)
    const E = o.enclose;
    const hasG = (x, y, dx, dy) => { for (let k = 1; k <= E; k++) { const xx = x + dx * k, yy = y + dy * k; if (xx < 0 || yy < 0 || xx >= W || yy >= H) return false; if (G[yy * W + xx]) return true; } return false; };
    const glyphMask = new Uint8Array(W * H);
    for (const b of bubbles) {
      for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0; x <= b.x1; x++) {
        const i = y * W + x;
        if (G[i] || wh[i] < 0.28) continue;
        // von Grün umschlossen; eine Seite darf fehlen (Blasen werden von anderen Zeichen teilweise überdeckt)
        const sides = (hasG(x, y, -1, 0) ? 1 : 0) + (hasG(x, y, 1, 0) ? 1 : 0) + (hasG(x, y, 0, -1) ? 1 : 0) + (hasG(x, y, 0, 1) ? 1 : 0);
        if (sides >= 3) glyphMask[i] = 1;
      }
    }

    // Ziffern-Teile zu Zeichen verbinden
    const gl = new Int32Array(W * H);
    const parts = [];
    for (let s = 0; s < glyphMask.length; s++) {
      if (!glyphMask[s] || gl[s]) continue;
      const id = parts.length + 1;
      const c = { x0: W, y0: H, x1: 0, y1: 0, n: 0 };
      const st = [s]; gl[s] = id;
      while (st.length) {
        const p = st.pop(), px = p % W, py = (p - px) / W;
        c.n++;
        if (px < c.x0) c.x0 = px; if (px > c.x1) c.x1 = px; if (py < c.y0) c.y0 = py; if (py > c.y1) c.y1 = py;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const x = px + dx, y = py + dy;
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          const q = y * W + x;
          if (glyphMask[q] && !gl[q]) { gl[q] = id; st.push(q); }
        }
      }
      parts.push(c);
    }
    // Teile, die sich berühren oder fast berühren (z. B. gebrochene Striche einer 4), zusammenfassen
    let merged = true;
    while (merged) {
      merged = false;
      outer: for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
        const a = parts[i], b = parts[j];
        const gx = Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1) - 1, gy = Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1) - 1;
        if (gx <= 0 && gy <= 0 && Math.max(a.x1, b.x1) - Math.min(a.x0, b.x0) <= 6) {
          a.x0 = Math.min(a.x0, b.x0); a.x1 = Math.max(a.x1, b.x1); a.y0 = Math.min(a.y0, b.y0); a.y1 = Math.max(a.y1, b.y1); a.n += b.n;
          parts.splice(j, 1); merged = true; break outer;
        }
      }
    }

    // Zeichen lesen
    const glyphs = [], rejected = [];
    for (const p of parts) {
      const w = p.x1 - p.x0 + 1, h = p.y1 - p.y0 + 1;
      if (h < 5 || h > 9 || w < 1 || w > 7 || p.n < 5) { rejected.push({ x0: p.x0, y0: p.y0, x1: p.x1, y1: p.y1, n: p.n }); continue; }
      const c = classify(wh, W, p, o.learned !== false);
      glyphs.push({ ...p, cx: (p.x0 + p.x1) / 2, cy: (p.y0 + p.y1) / 2, digit: c.digit, score: c.score, margin: c.margin, grid: c.grid, ranked: c.ranked, ok: c.score >= o.minScore && c.margin >= o.minMargin });
    }

    // Zeichen zu Nummern: eine 1 mit einem Zeichen direkt daneben (Lücke ≤ 3 px, gleiche Höhe) = 10, 11, 12; sonst getrennte Spieler
    glyphs.sort((a, b) => a.x0 - b.x0);
    const used = new Set();
    const members = [];
    for (let i = 0; i < glyphs.length; i++) {
      if (used.has(i)) continue;
      const a = glyphs[i];
      if (!a.ok) continue;
      let num = a.digit, x = a.cx, y = a.cy, score = a.score;
      for (let j = i + 1; j < glyphs.length; j++) {
        if (used.has(j)) continue;
        const b = glyphs[j];
        if (!b.ok || b.x0 - a.x1 - 1 > 3 || Math.abs(b.cy - a.cy) > 2) continue;
        const two = a.digit * 10 + b.digit;
        if (a.digit === 1 && two <= o.maxNum) { num = two; x = (a.cx + b.cx) / 2; y = (a.cy + b.cy) / 2; score = Math.min(a.score, b.score); used.add(j); }
        break;
      }
      used.add(i);
      if (num >= 1 && num <= o.maxNum) members.push({ num, x, y, score });
    }
    // dieselbe Nummer zweimal -> die sicherere
    const byNum = new Map();
    for (const m of members) { const k = byNum.get(m.num); if (!k || m.score > k.score) byNum.set(m.num, m); }

    // grüne Flächen ohne lesbare Ziffer = Squad-Mitglied unklar (verdeckt/überlagert)
    const unknown = [];
    for (const g of glyphs) if (!g.ok && g.n >= 8) unknown.push({ x: g.cx, y: g.cy, area: g.n, w: g.x1 - g.x0 + 1, h: g.y1 - g.y0 + 1, why: 'ziffer' });
    for (const b of bubbles) {
      const inside = (x, y) => x >= b.x0 - 1 && x <= b.x1 + 1 && y >= b.y0 - 1 && y <= b.y1 + 1;
      const has = members.some(m => inside(m.x, m.y)) || glyphs.some(g => !g.ok && inside(g.cx, g.cy));
      if (!has) unknown.push({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2, area: b.area, w: b.x1 - b.x0 + 1, h: b.y1 - b.y0 + 1 });
    }
    return { members: [...byNum.values()].sort((a, b) => a.num - b.num), unknown, glyphs: glyphs.map(g => ({ x0: g.x0, y0: g.y0, x1: g.x1, y1: g.y1, digit: g.digit, score: +g.score.toFixed(2), ok: g.ok, grid: o.debug ? Array.from(g.grid) : undefined, ranked: o.debug ? g.ranked.map(r => r.digit + ':' + r.score.toFixed(2)).join(' ') : undefined })), bubbles: bubbles.length, rejected };
  }

  // ---------------------------------------------------------------- Drehung aus der Kompassleiste über der Karte
  // Die Leiste (Buchstaben N/NO/…, Striche alle 22,5°, Punkte dazwischen) wandert beim Drehen seitwärts: sichtbar sind ca. 91° auf Kartenbreite.
  // Die Verschiebung zwischen zwei Bildern ist unabhängig von Position und Gedränge und gibt die Drehung in Grad.
  const STRIP_DEG = 91.4;       // so viele Grad sind auf der Breite der Leiste zu sehen (gemessen an 1080p: 128 px je 45° bei 260 px)

  // img: RGBA-Ausschnitt der Leiste. Ergebnis: Helligkeit je Spalte (helle cyanfarbene Zeichen/Striche)
  function stripProfile(img) {
    const W = img.width, H = img.height, d = img.data;
    const out = new Float32Array(W);
    for (let x = 0; x < W; x++) {
      let s = 0;
      for (let y = 0; y < H; y++) {
        const i = (y * W + x) * 4, g = d[i + 1], b = d[i + 2];
        if (g > 110 && b > 110) s += Math.min(1, (Math.min(g, b) - 110) / 100);
      }
      out[x] = s;
    }
    return out;
  }

  // Beschriftungen der Kompassleiste: helle Buchstabenblöcke oben, Himmelsrichtungen alle 45°. Große Schrift = N/O/S/W ('card'),
  // kleine Schrift = NO/SO/SW/NW ('inter'). Die Mitte eines Blocks liegt (auf ±1 px) auf dem Strich seiner Richtung.
  // Nur das breite W (≈ 0,59 der Leistenhöhe, N ≈ 0,45) wird am Umriss erkannt; die anderen Buchstaben sind zu klein/weich dafür.
  function stripLabels(img) {
    const W = img.width, H = img.height, d = img.data;
    // Buchstaben sind hellcyan bis weiß; ein heller grauer Hintergrund (Szene scheint durch die Leiste) oder die Oberkante zählt nicht
    const bright = (x, y) => { const i = (y * W + x) * 4, r = d[i], g = d[i + 1], b = d[i + 2]; return g > 110 && b > 110 && (g - r >= 25 || Math.min(r, g, b) >= 215); };
    const rows = Math.max(8, H - Math.round(H * 7 / 22));     // darunter liegen die Striche
    const cc = new Int32Array(W);
    for (let x = 0; x < W; x++) for (let y = 0; y < rows; y++) if (bright(x, y)) cc[x]++;
    const boxes = []; let cur = null;
    for (let x = 0; x < W; x++) {
      if (cc[x] > 0) { if (cur && x - cur.x1 <= 3) cur.x1 = x; else { cur = { x0: x, x1: x }; boxes.push(cur); } }
    }
    const labels = [];
    for (const b of boxes) {
      let top = rows, bot = -1;
      for (let x = b.x0; x <= b.x1; x++) for (let y = 0; y < rows; y++) if (bright(x, y)) { if (y < top) top = y; if (y > bot) bot = y; }
      const w = b.x1 - b.x0 + 1, h = bot - top + 1, clipped = b.x0 <= 0 || b.x1 >= W - 1;
      if (h < 0.33 * H || w < 0.2 * H) continue;               // Reste und angeschnittene Zeichen
      // Zwei Buchstaben (NO, SO …) sind deutlich breiter als hoch (≥ 1,33), ein einzelner Buchstabe nicht; die Höhe allein ist an der Grenze unsicher
      const ratio = w / h;
      const type = h >= 0.45 * H && ratio < 1.33 ? 'card' : 'inter';
      const wide = type === 'card' && w >= 0.52 * H && ratio >= 1.1;
      // N: zwei senkrechte Striche außen (je fast die ganze Höhe), dazwischen die Diagonale; E hat rechts nur drei Querbalken, S keinen Strich
      let glyph = wide ? 'W' : null;
      if (type === 'card' && !wide && !clipped && w >= 0.33 * H && w <= 0.56 * H) {
        const fill = x => { let n = 0; for (let y = top; y <= bot; y++) if (bright(x, y)) n++; return n / h; };
        const left = Math.max(fill(b.x0), fill(b.x0 + 1)), right = Math.max(fill(b.x1), fill(b.x1 - 1));
        if (left >= 0.7 && right >= 0.7) glyph = 'N';
      }
      labels.push({ x: (b.x0 + b.x1) / 2, w, h, type, clipped, wide, glyph });
    }
    return { labels, W, H };
  }

  // a -> b: Inhalt von a erscheint in b um d Pixel verschoben. Ergebnis { d (px, Teilpixel), conf, margin, deg } – deg > 0 = nach rechts gedreht.
  function stripShift(a, b, maxShift = 60) {
    const n = Math.min(a.length, b.length);
    if (n < 40) return { ok: false, d: 0, conf: 0, deg: 0 };
    let ma = 0, mb = 0;
    for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
    ma /= n; mb /= n;
    const lim = Math.min(maxShift, Math.floor(n / 2));
    const res = new Float32Array(2 * lim + 1);
    let best = -2, bi = 0;
    for (let d = -lim; d <= lim; d++) {
      let s = 0, na = 0, nb = 0;
      for (let x = Math.max(0, -d); x < Math.min(n, n - d); x++) { const u = a[x] - ma, v = b[x + d] - mb; s += u * v; na += u * u; nb += v * v; }
      const c = na > 0 && nb > 0 ? s / Math.sqrt(na * nb) : 0;
      res[d + lim] = c;
      if (c > best) { best = c; bi = d + lim; }
    }
    // zweitbester Gipfel (mindestens 4 px entfernt) – zeigt, ob die Zuordnung eindeutig ist
    let second = -2;
    for (let i = 0; i < res.length; i++) if (Math.abs(i - bi) > 3 && res[i] > second) second = res[i];
    let d = bi - lim;
    if (bi > 0 && bi < res.length - 1) {          // Teilpixel (Parabel durch drei Punkte)
      const l = res[bi - 1], r = res[bi + 1], den = l - 2 * best + r;
      if (den < 0) d += 0.5 * (l - r) / den;
    }
    const pxPerDeg = n / STRIP_DEG;
    return { ok: best >= 0.6 && best - second >= 0.08, d, conf: best, margin: best - second, deg: -d / pxPerDeg };
  }

  // ---------------------------------------------------------------- Lage
  // dx/dy in Pixeln vom Kartenmittelpunkt (= du). rotates: Karte dreht sich mit (oben = vorwärts).
  // Ergebnis: angle in Grad, 0 = oben, im Uhrzeigersinn; dist in Pixeln.
  function polar(dx, dy) {
    const dist = Math.hypot(dx, dy);
    let a = Math.atan2(dx, -dy) * 180 / Math.PI;
    if (a < 0) a += 360;
    return { angle: a, dist };
  }
  function relWord(angle) {
    const a = ((angle % 360) + 360) % 360;
    if (a < 22.5 || a >= 337.5) return 'voraus';
    if (a < 67.5) return 'vorne rechts';
    if (a < 112.5) return 'rechts';
    if (a < 157.5) return 'hinten rechts';
    if (a < 202.5) return 'hinter dir';
    if (a < 247.5) return 'hinten links';
    if (a < 292.5) return 'links';
    return 'vorne links';
  }
  function cardinal(angle) {
    const names = ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'];
    return names[Math.round((((angle % 360) + 360) % 360) / 45) % 8];
  }

  // ---------------------------------------------------------------- Squad-Liste
  const HEAD = ['diamonds', 'spades', 'hearts', 'clubs', 'squad', 'diamond', 'spade', 'heart', 'club'];
  const lev = (a, b) => {
    const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
    let p = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) { const c = [i]; for (let j = 1; j <= n; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; }
    return p[n];
  };
  const isHead = w => { const x = w.toLowerCase(); return HEAD.some(h => lev(x, h) <= (h.length >= 6 ? 2 : 1)); };

  // lines: OCR-Zeilen der Squad-Liste ("2 (ii) Wh1tebe4rd", "4 [+] MalloryKnoxx 4»", Kopfzeilen "SPADES" …).
  // Ergebnis: [{ num, raw }] – raw ist das längste namensähnliche Wort; der Abgleich mit bekannten Namen passiert später.

  // Nummer links neben einem Namen in der Squad-Liste (die OCR liest die kleinen Ziffern oft nicht).
  // rgb: { w, h, data } RGBA-Ausschnitt der Liste (Originalgröße), yc: Zeilenmitte in Pixeln. Gibt { num, score } oder null.
  function readListNumber(rgb, yc, o) {
    o = o || {};
    const W = rgb.w, H = rgb.h, d = rgb.data;
    const xa = Math.max(0, Math.round(W * (o.x0 === undefined ? 0.09 : o.x0))), xb = Math.min(W - 1, Math.round(W * (o.x1 === undefined ? 0.185 : o.x1)));
    const ya = Math.max(0, Math.round(yc) - 7), yb = Math.min(H - 1, Math.round(yc) + 7);
    if (xb <= xa || yb <= ya) return null;
    let mn = 255, mx = 0;
    const lum = new Float32Array(W * H);
    for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
      const j = (y * W + x) * 4, l = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
      lum[y * W + x] = l; if (l < mn) mn = l; if (l > mx) mx = l;
    }
    if (mx - mn < 50 || mx < 130) return null;
    const t = mn + 0.5 * (mx - mn);
    const wh = new Float32Array(W * H), on = new Uint8Array(W * H);
    for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) { const l = lum[y * W + x]; if (l >= t) { on[y * W + x] = 1; wh[y * W + x] = Math.min(1, (l - t) / Math.max(1, 255 - t) * 1.6 + 0.35); } }
    // zusammenhängende helle Flecken
    const seen = new Uint8Array(W * H), parts = [];
    for (let s0 = ya * W; s0 < (yb + 1) * W; s0++) {
      if (!on[s0] || seen[s0]) continue;
      const c = { x0: W, y0: H, x1: 0, y1: 0, n: 0 }, st = [s0]; seen[s0] = 1;
      while (st.length) {
        const p = st.pop(), px = p % W, py = (p - px) / W;
        c.n++; if (px < c.x0) c.x0 = px; if (px > c.x1) c.x1 = px; if (py < c.y0) c.y0 = py; if (py > c.y1) c.y1 = py;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const x = px + dx, y = py + dy;
          if (x < xa || y < ya || x > xb || y > yb) continue;
          const q = y * W + x; if (on[q] && !seen[q]) { seen[q] = 1; st.push(q); }
        }
      }
      parts.push(c);
    }
    const glyphs = parts.filter(c => { const w = c.x1 - c.x0 + 1, h = c.y1 - c.y0 + 1; return h >= 7 && h <= 14 && w >= 2 && w <= 10 && c.n >= 12; })
      .sort((a, b) => a.x0 - b.x0);
    if (!glyphs.length) return null;
    const read = g => { const c = classify(wh, W, g, true); return { digit: c.digit, score: c.score, margin: c.margin }; };
    const a = read(glyphs[0]);
    if (o.debug) return { digit: a.digit, score: a.score, margin: a.margin, glyph: glyphs[0], grid: classify(wh, W, glyphs[0], true).grid };
    if (a.score < 0.6 || a.margin < 0.06) return null;
    let num = a.digit, score = a.score;
    const b = glyphs[1];
    if (a.digit === 1 && b && b.x0 - glyphs[0].x1 - 1 <= 3 && Math.abs((b.y0 + b.y1) - (glyphs[0].y0 + glyphs[0].y1)) <= 3) {
      const r = read(b);
      if (r.score >= 0.6 && 10 + r.digit <= 12) { num = 10 + r.digit; score = Math.min(score, r.score); }
    }
    return num >= 1 && num <= 12 ? { num, score } : null;
  }

  // Alle Nummern in der Nummernspalte der Squad-Liste (jede Zeile hat links eine Ziffer). Damit lassen sich die Zeilen auch dann finden,
  // wenn die OCR sie nicht liest (gelb markierter Gruppenführer, Überschriften …) und wenn sich die Liste durch Beitritte/Abgänge verschiebt.
  // rgb: { w, h, data } RGBA-Ausschnitt in Originalgröße; o.k: Größenfaktor gegenüber 1080p. Gibt [{ num, yc, x0, score }] von oben nach unten.
  function findListNumbers(rgb, o) {
    o = o || {};
    const k = Number(o.k) > 0 ? Number(o.k) : 1;
    const W = rgb.w, H = rgb.h, d = rgb.data;
    const xa = Math.max(0, Math.round(W * 0.09)), xb = Math.min(W - 1, Math.round(W * 0.185));
    const sw = xb - xa + 1;
    if (sw < 4 || H < 8) return [];
    const lum = new Float32Array(sw * H), integ = new Float64Array((sw + 1) * (H + 1));
    for (let y = 0; y < H; y++) {
      let run = 0;
      for (let x = 0; x < sw; x++) {
        const j = (y * W + xa + x) * 4, l = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
        lum[y * sw + x] = l; run += l;
        integ[(y + 1) * (sw + 1) + x + 1] = integ[y * (sw + 1) + x + 1] + run;
      }
    }
    const R = Math.max(6, Math.round(10 * k));
    const mean = (x, y) => {
      const x0 = Math.max(0, x - R), x1 = Math.min(sw - 1, x + R), y0 = Math.max(0, y - R), y1 = Math.min(H - 1, y + R);
      const a = integ[(y1 + 1) * (sw + 1) + x1 + 1] - integ[y0 * (sw + 1) + x1 + 1] - integ[(y1 + 1) * (sw + 1) + x0] + integ[y0 * (sw + 1) + x0];
      return a / ((x1 - x0 + 1) * (y1 - y0 + 1));
    };
    const on = new Uint8Array(sw * H), wh = new Float32Array(sw * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < sw; x++) {
      const l = lum[y * sw + x];
      if (l < 150) continue;
      const m = mean(x, y);
      if (l >= m + 35) { on[y * sw + x] = 1; wh[y * sw + x] = Math.min(1, 0.4 + (l - m) / 130); }
    }
    const seen = new Uint8Array(sw * H), parts = [];
    for (let s0 = 0; s0 < sw * H; s0++) {
      if (!on[s0] || seen[s0]) continue;
      const c = { x0: sw, y0: H, x1: 0, y1: 0, n: 0 }, st = [s0]; seen[s0] = 1;
      while (st.length) {
        const p = st.pop(), px = p % sw, py = (p - px) / sw;
        c.n++; if (px < c.x0) c.x0 = px; if (px > c.x1) c.x1 = px; if (py < c.y0) c.y0 = py; if (py > c.y1) c.y1 = py;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const x = px + dx, y = py + dy;
          if (x < 0 || y < 0 || x >= sw || y >= H) continue;
          const q = y * sw + x; if (on[q] && !seen[q]) { seen[q] = 1; st.push(q); }
        }
      }
      parts.push(c);
    }
    const ok = parts.filter(c => { const w = c.x1 - c.x0 + 1, h = c.y1 - c.y0 + 1; return h >= 6.5 * k && h <= 14.5 * k && w >= 2 * k && w <= 10 * k && c.n >= 12 * k * k; })
      .sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
    const used = new Set(), found = [];
    for (let i = 0; i < ok.length; i++) {
      if (used.has(i)) continue;
      const a = ok[i];
      const cl = classify(wh, sw, a, true);
      if (cl.score < 0.65 || cl.margin < 0.06) continue;
      let num = cl.digit, score = cl.score, x0 = a.x0, yc = (a.y0 + a.y1) / 2;
      if (cl.digit === 1) {                      // zweistellig (10–12): rechts daneben eine weitere Ziffer auf gleicher Höhe
        for (let j = 0; j < ok.length; j++) {
          const b = ok[j];
          if (j === i || used.has(j) || b.x0 <= a.x1 || b.x0 - a.x1 - 1 > 3 * k || Math.abs((b.y0 + b.y1) - (a.y0 + a.y1)) > 3 * k) continue;
          const r = classify(wh, sw, b, true);
          if (r.score >= 0.65 && 10 + r.digit <= 12) { num = 10 + r.digit; score = Math.min(score, r.score); used.add(j); }
          break;
        }
      }
      if (o.debug) console.log('cand', num, yc, a.x0, a.x1, a.y0, a.y1, score.toFixed(2), cl.margin.toFixed(2));
      if (num >= 1 && num <= 12) found.push({ num, yc, x0: xa + x0, score });
    }
    if (!found.length) return [];
    // Ziffern stehen in einer Spalte untereinander: Ausreißer (Text, Symbole) fallen heraus
    const xs = found.map(f => f.x0).sort((p, q) => p - q), mid = xs[Math.floor(xs.length / 2)];
    const col = found.filter(f => Math.abs(f.x0 - mid) <= 3 * k);
    const best = new Map();
    for (const f of col) { const b = best.get(f.num); if (!b || f.score > b.score) best.set(f.num, f); }
    return [...best.values()].sort((p, q) => p.yc - q.yc).map(f => ({ ...f, yc: +f.yc.toFixed(1) }));
  }

  // Goldener Stern auf der Karte = Gruppenführer (statt einer Blase mit Ziffer). Goldton, Kern oft fast weiß; Umriss wird mit Schein zusammengefasst.
  // Gibt [{ x, y, n }] (Mittelpunkt in Kartenpixeln, n = Anzahl Goldpixel), größte zuerst. o.k: Größenfaktor gegenüber 1080p.
  function findStars(img, o) {
    o = o || {};
    const k = Number(o.k) > 0 ? Number(o.k) : 1;
    const W = img.width, H = img.height, d = img.data;
    const gold = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4, r = d[i], g = d[i + 1], b = d[i + 2];
      if (r < 110 || g < 90 || b > 0.45 * Math.max(r, g)) continue;
      const c = hsv(r, g, b);
      if (c.h >= 38 && c.h <= 60 && c.s >= 0.5 && c.v >= 0.45) gold[y * W + x] = 1;
    }
    // Pixel desselben Sterns liegen höchstens ~3 px auseinander
    const link = Math.max(2, Math.round(3 * k)), seen = new Uint8Array(W * H), out = [];
    for (let s0 = 0; s0 < W * H; s0++) {
      if (!gold[s0] || seen[s0]) continue;
      const st = [s0]; seen[s0] = 1;
      const c = { x0: W, y0: H, x1: 0, y1: 0, n: 0, sx: 0, sy: 0 };
      while (st.length) {
        const p = st.pop(), px = p % W, py = (p - px) / W;
        c.n++; c.sx += px; c.sy += py;
        if (px < c.x0) c.x0 = px; if (px > c.x1) c.x1 = px; if (py < c.y0) c.y0 = py; if (py > c.y1) c.y1 = py;
        for (let dy = -link; dy <= link; dy++) for (let dx = -link; dx <= link; dx++) {
          const x = px + dx, y = py + dy;
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          const q = y * W + x; if (gold[q] && !seen[q]) { seen[q] = 1; st.push(q); }
        }
      }
      const w = c.x1 - c.x0 + 1, h = c.y1 - c.y0 + 1;
      if (c.n < 14 * k * k || w < 7 * k || h < 6 * k || w > 26 * k || h > 28 * k) continue;
      out.push({ x: (c.x0 + c.x1) / 2, y: (c.y0 + c.y1) / 2, n: c.n });
    }
    return out.sort((a, b) => b.n - a.n);
  }

  function parseSquadList(lines) {
    const out = [];
    for (const line of lines || []) {
      const obj = line && typeof line === 'object' ? line : null;
      const text = String(obj ? obj.text : line || '').replace(/[\[\](){}|«»]/g, ' ').trim();
      const toks = text.split(/\s+/).filter(Boolean);
      if (toks.length < 2) continue;
      if (!/^\d{1,2}$/.test(toks[0])) continue;
      const num = Number(toks[0]);
      if (num < 1 || num > 12) continue;
      const words = toks.slice(1).map(t => t.replace(/[^A-Za-z0-9_]/g, '')).filter(t => t.length >= 3);
      if (!words.length) continue;
      if (words.every(isHead)) continue;
      let best = words[0];
      for (const w of words) if (w.length >= best.length) best = w;
      if (isHead(best)) continue;
      const e = { num, raw: best, yc: obj && obj.bbox ? (obj.bbox.y0 + obj.bbox.y1) / 2 : null };
      // Die OCR trennt Namen manchmal mitten im Wort („Whi tebedrd“): die zusammengesetzte Schreibweise dient als zweiter Versuch beim Abgleich
      const joined = words.filter(w => !isHead(w)).join('');
      if (words.length > 1 && joined !== best && joined.length <= 20) Object.defineProperty(e, 'alt', { value: joined, enumerable: false });
      out.push(e);
    }
    return out;
  }

  return { findMembers, classify, stripProfile, stripShift, stripLabels, colorHue, hsv, STRIP_DEG, polar, relWord, cardinal, parseSquadList, readListNumber, findListNumbers, findStars, GLYPHS, DEF };
});
