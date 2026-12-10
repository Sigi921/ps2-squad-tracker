// Layout der Social-Seiten: findet aus wenigen OCR-Ankerwörtern Maßstab und Position der Namensspalten.
// Zwei Seitentypen:
//   'platoon' – Social → Platoon: Spaltenköpfe OUTFIT/NAME/BR/LOCATION, rechts daneben die Seiten-Squads (BRAVO, CHARLIE, DELTA)
//   'squad'   – Squad-Ansicht: Spaltenköpfe CLASS/OUTFIT/NAME/BR/LOCATION, nur eine breite Liste, unten „INVITE TO SQUAD“
// Anker 1: Spaltenköpfe OUTFIT + LOCATION. Anker 2 (Rückfall, Platoon): die drei Squad-Beschriftungen rechts.
// Anker 3 (Rückfall, Squad): die [TAG]-Zeilen und Gruppenköpfe (DIAMONDS, SPADES …) der Liste selbst.
// Reine Funktionen (Renderer + Node-Tests). Referenzmaße aus 1903×1031- bzw. 655×596-Screenshots, alles skaliert mit.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Layout = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const REF = {
    dx: 226,                 // LOCATION.x0 - OUTFIT.x0
    nameDx: 49, nameW: 110,  // Namensspalte ab OUTFIT.x0 (Namen sind im Spiel auf ~110 px gekürzt)
    tagDx: -6, tagW: 55,
    sideDx: -4, sideW: 88,   // Seiten-Squads relativ zur Beschriftung (BRAVO …)
    y0: 26, h: 520,          // Listenbereich ab Mitte der Spaltenköpfe (inkl. erster Kopfzeile, wird gefiltert)
    slotGap1: 171, slotGap2: 182,   // Abstand Beschriftung 1→2 und 2→3
    slot1ToName: 352,        // Beschriftung 1 (x) → Namensspalte der großen Liste
    labelToHeaderY: 8,       // Mitte der Beschriftung liegt ca. 8 px über der Mitte der Spaltenköpfe
    nameToCol: 0.3,          // NAME.x0-OUTFIT.x0 geteilt durch dx: Platoon ≈ 0,43, Squad ≈ 0,18
  };
  // Squad-Seite (eine breite Liste mit CLASS-Spalte, Namen nicht gekürzt)
  const REF_SQUAD = {
    dx: 356,                 // LOCATION.x0 - OUTFIT.x0
    nameDx: 60, nameW: 250,  // Namensspalte ab OUTFIT.x0, endet vor dem BR-Symbol
    tagDx: -7, tagW: 62,
    y0: 26, h: 520,
    pitch: 33.5,             // Zeilenabstand
    nameFromTag: 63,         // linker Rand des Tag-Texts → Namensspalte (Rückfall über Tags)
    brGap: 8,                // Namensspalte endet so weit vor dem BR-Kopf
  };
  const SQUAD_NAMES = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel'];
  const GROUPS = ['diamonds', 'spades', 'hearts', 'clubs'];

  const norm = t => String(t || '').replace(/[^A-Za-z]/g, '').toLowerCase();
  const yc = w => (w.y0 + w.y1) / 2;
  const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };

  function lev(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    return d[a.length][b.length];
  }

  // Squad-Name erkennen, auch mit Anhängsel ("DELTAS", "BRAVOS") und leichten OCR-Fehlern ("sRAVD")
  function squadName(text) {
    const n = norm(text);
    if (n.length < 4) return null;
    for (const s of SQUAD_NAMES) {
      if (n.startsWith(s) || n.startsWith(s.slice(0, -1)) && n.length <= s.length + 1 && lev(n.slice(0, s.length), s) <= 1) return s;
      if (n.length <= s.length + 2 && lev(n.slice(0, s.length), s) <= 1 && s.length >= 5) return s;
    }
    return null;
  }

  function findHeader(words) {
    const outs = words.filter(w => norm(w.text) === 'outfit');
    const locs = words.filter(w => norm(w.text) === 'location');
    let best = null;
    for (const o of outs) for (const l of locs) {
      const dx = l.x0 - o.x0;
      const dy = Math.abs(yc(l) - yc(o));
      if (dx < 60 || dy > dx * 0.15) continue;
      if (!best || dy < best.dy) best = { o, l, dx, dy };
    }
    return best;
  }

  function labelCandidates(words) {
    const out = [];
    for (const w of words) {
      const name = squadName(w.text);
      if (!name) continue;
      if (out.some(x => Math.abs(x.x0 - w.x0) < 20 && Math.abs(yc(x) - yc(w)) < 30)) continue;
      out.push({ name, x0: w.x0, y: yc(w) });
    }
    return out.sort((a, b) => a.x0 - b.x0);
  }

  // Drei Beschriftungen mit dem festen Abstandsmuster suchen -> Maßstab + Position
  function findSlots(words) {
    const c = labelCandidates(words);
    let best = null;
    for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) for (let k = j + 1; k < c.length; k++) {
      const s = (c[k].x0 - c[i].x0) / (REF.slotGap1 + REF.slotGap2);
      if (s < 0.3 || s > 4) continue;
      const e1 = Math.abs((c[j].x0 - c[i].x0) / s - REF.slotGap1);
      const e2 = Math.abs((c[k].x0 - c[j].x0) / s - REF.slotGap2);
      const ey = Math.max(c[i].y, c[j].y, c[k].y) - Math.min(c[i].y, c[j].y, c[k].y);
      if (e1 > 22 || e2 > 24 || ey > 40 * s) continue;
      const err = e1 + e2 + ey * 0.2;
      if (!best || err < best.err) best = { labels: [c[i], c[j], c[k]], s, err };
    }
    return best;
  }

  // ---- Tag-Zeilen ("[DWHQ]") und Gruppenköpfe der Liste ----
  const TAG_RE = /^[\[(][A-Za-z0-9]{2,4}[\])}]/;
  function tagWords(words) { return words.filter(w => TAG_RE.test(String(w.text).trim())); }

  // Größte Gruppe von Tag-Wörtern mit (fast) gleichem linken Rand = die Tag-Spalte
  function tagColumn(words) {
    const tags = tagWords(words).sort((a, b) => a.x0 - b.x0);
    let best = [];
    for (const t of tags) {
      const grp = tags.filter(u => Math.abs(u.x0 - t.x0) <= 10);
      if (grp.length > best.length) best = grp;
    }
    // doppelte Funde derselben Zeile (aus mehreren Suchläufen) zusammenfassen
    const rows = [];
    for (const t of best.sort((a, b) => yc(a) - yc(b))) {
      const last = rows[rows.length - 1];
      if (last && Math.abs(yc(t) - last.y) < 10) { last.x0 = Math.min(last.x0, t.x0); continue; }
      rows.push({ y: yc(t), x0: t.x0, y0: t.y0, y1: t.y1 });
    }
    return rows;
  }

  function tagPitch(words) {
    const rows = tagColumn(words);
    const gaps = [];
    for (let i = 1; i < rows.length; i++) { const g = rows[i].y - rows[i - 1].y; if (g >= 14) gaps.push(g); }
    return gaps.length ? Math.min(...gaps) : 0;
  }

  // Wo hört die Liste unten auf? "INVITE TO SQUAD/PLATOON" steht links unter der Liste.
  function listBottom(words, ox, yTop, s) {
    let bottom = Infinity;
    for (const w of words) {
      const n = norm(w.text);
      if (n !== 'invite' && n !== 'squad' && n !== 'platoon') continue;
      if (w.y0 < yTop + 90 * s) continue;                  // Überschrift "ALPHA SQUAD" o. ä. oberhalb zählt nicht
      if (w.x0 < ox - 120 * s || w.x0 > ox + 60 * s) continue;
      bottom = Math.min(bottom, w.y0 - 3 * s);
    }
    return bottom;
  }

  function clip(r, W, H) {
    const x = Math.max(0, Math.round(r.x)), y = Math.max(0, Math.round(r.y));
    return { x, y, w: Math.min(W - x, Math.round(r.w)), h: Math.min(H - y, Math.round(r.h)) };
  }

  function buildPlatoon(s, ox, yHeader, labels, size) {
    const y = yHeader + REF.y0 * s, h = REF.h * s;
    return {
      page: 'platoon',
      scale: s,
      header: { x: ox, y: yHeader },
      big: {
        name: clip({ x: ox + REF.nameDx * s, y, w: REF.nameW * s, h }, size.width, size.height),
        tag: clip({ x: ox + REF.tagDx * s, y, w: REF.tagW * s, h }, size.width, size.height),
      },
      sides: labels.map(l => ({
        label: l.name.toUpperCase(),
        name: clip({ x: l.x0 + REF.sideDx * s, y, w: REF.sideW * s, h }, size.width, size.height),
      })),
    };
  }

  // ox = x des OUTFIT-Kopfes (bzw. Gegenstück), yTop/yBottom = Listenbereich, brX = x des BR-Kopfes (falls gefunden)
  function buildSquad(s, ox, yTop, yBottom, brX, size) {
    const R = REF_SQUAD;
    const nameX = ox + R.nameDx * s;
    let nameW = R.nameW * s;
    if (brX && brX > nameX + 60 * s) nameW = Math.min(nameW, brX - R.brGap * s - nameX);
    const h = Math.min(R.h * s, yBottom - yTop);
    return {
      page: 'squad',
      scale: s,
      header: { x: ox, y: yTop - R.y0 * s },
      big: {
        name: clip({ x: nameX, y: yTop, w: nameW, h }, size.width, size.height),
        tag: clip({ x: ox + R.tagDx * s, y: yTop, w: R.tagW * s, h }, size.width, size.height),
      },
      sides: [],
    };
  }

  // Welche Seite ist es? Aus den Spaltenköpfen (CLASS / Lage von NAME) bzw. dem Zeilenabstand der Tag-Zeilen.
  function headerKind(words, hdr, slots) {
    const ox = hdr.o.x0, dx = hdr.dx;
    const row = words.filter(w => Math.abs(yc(w) - yc(hdr.l)) <= Math.max(14, dx * 0.06));
    if (row.some(w => norm(w.text) === 'class' && ox - w.x0 > dx * 0.08 && ox - w.x0 < dx * 0.4)) return 'squad';
    const n = row.find(w => norm(w.text) === 'name' && w.x0 > ox && w.x0 < hdr.l.x0);
    if (n) return (n.x0 - ox) / dx < REF.nameToCol ? 'squad' : 'platoon';
    if (slots) return 'platoon';
    const p = tagPitch(words);
    if (p) return p / dx < 0.118 ? 'squad' : 'platoon';   // Platoon ≈ 32/226 = 0,14, Squad ≈ 33,5/356 = 0,094
    return 'platoon';
  }

  // Squad-Seite ohne lesbare Spaltenköpfe: aus [TAG]-Zeilen (Zeilenabstand = Maßstab) und Gruppenköpfen
  function computeRows(words, size) {
    const col = tagColumn(words);
    if (col.length < 2) return null;
    const gaps = [];
    for (let i = 1; i < col.length; i++) { const g = col[i].y - col[i - 1].y; if (g >= 14) gaps.push(g); }
    if (!gaps.length) return null;
    const pitch = Math.min(...gaps);
    const s = pitch / REF_SQUAD.pitch;
    if (s < 0.5 || s > 4) return null;
    const tagX0 = Math.min(...col.map(r => r.x0));
    const ox = tagX0 + (REF_SQUAD.nameFromTag - REF_SQUAD.nameDx) * s;   // OUTFIT-Gegenstück, damit buildSquad dieselbe Rechnung nutzt
    // Oberkante: erste Tag-Zeile bzw. der Gruppenkopf darüber (steht links der Tag-Spalte)
    let top = Math.min(...col.map(r => r.y0));
    for (const w of words) {
      if (!GROUPS.some(g => norm(w.text).startsWith(g.slice(0, 5)))) continue;
      if (tagX0 - w.x0 < 20 * s || tagX0 - w.x0 > 120 * s) continue;
      if (w.y0 < top && top - w.y0 < 3 * pitch) top = w.y0;
    }
    const yTop = Math.max(0, top - 8 * s);
    const bottom = Math.min(size.height, yTop + REF_SQUAD.h * s, listBottom(words, ox, yTop, s));
    return buildSquad(s, ox, yTop, bottom, 0, size);
  }

  // words: [{text,x0,y0,x1,y1}] in Originalkoordinaten; size: {width,height}
  function compute(words, size) {
    const slots = findSlots(words);
    const hdr = findHeader(words);
    if (hdr) {
      const kind = headerKind(words, hdr, slots);
      if (kind === 'squad') {
        const s = hdr.dx / REF_SQUAD.dx;
        if (s >= 0.3 && s <= 4) {
          const yH = yc(hdr.l);
          const yTop = yH + REF_SQUAD.y0 * s;
          const br = words.find(w => norm(w.text) === 'br' && Math.abs(yc(w) - yH) <= 12 * s && w.x0 > hdr.o.x0 + 150 * s && w.x0 < hdr.l.x0);
          const bottom = Math.min(size.height, yTop + REF_SQUAD.h * s, listBottom(words, hdr.o.x0, yTop, s));
          return { ...buildSquad(s, hdr.o.x0, yTop, bottom, br ? br.x0 : 0, size), via: 'header' };
        }
      } else {
        const s = hdr.dx / REF.dx;
        if (s >= 0.3 && s <= 4) {
          let labels = slots ? slots.labels : [];
          if (!labels.length) {
            labels = labelCandidates(words).filter(l => l.x0 > hdr.l.x0 + 60 * s && Math.abs(l.y - yc(hdr.l)) < 45 * s);
          }
          return { ...buildPlatoon(s, hdr.o.x0, yc(hdr.l), labels, size), via: 'header' };
        }
      }
    }
    if (slots) {
      const s = slots.s;
      const ox = slots.labels[0].x0 - REF.slot1ToName * s + (-REF.nameDx * s);   // OUTFIT.x0-Äquivalent
      const yH = slots.labels.reduce((a, l) => a + l.y, 0) / 3 + REF.labelToHeaderY * s;
      return { ...buildPlatoon(s, ox, yH, slots.labels, size), via: 'squads' };
    }
    const rows = computeRows(words, size);
    if (rows) return { ...rows, via: 'rows' };
    return null;
  }

  // Suchläufe für die Ankerwörter. OCR schwankt stark je nach Aufbereitung: das invertierte Graubild findet die kleinen,
  // dunklen Spaltenköpfe am besten (boost 1,5 ohne Rand: Platoon-Seite; boost 2,5 mit Rand: Kopfzeile direkt am Bildrand).
  function attemptsFor(size) {
    const W = size.width, H = size.height;
    const f2 = Math.min(2, Math.max(1, 3800 / W));
    const f3 = Math.min(3, Math.max(1, 3800 / W));
    const full = { x: 0, y: 0, w: W, h: H };
    const top = { x: 0, y: 0, w: W, h: Math.round(H * 0.6) };
    return [
      { region: full, factor: f2, psm: '11', opts: { mode: 'inv', boost: 1.5, pad: 0 } },
      { region: full, factor: f2, psm: '11', opts: { mode: 'inv', boost: 2.5, pad: 40 } },
      { region: full, factor: f3, psm: '11', opts: { mode: 'inv', boost: 2, pad: 40 } },
      { region: top, factor: f2, psm: '11', opts: { mode: 'color' } },
      { region: full, factor: f2, psm: '3', opts: { mode: 'color' } },
    ];
  }

  // Mehrere Suchläufe, bis das Layout sicher steht. locate(region, factor, psm, opts) -> Promise<Wörter in Originalkoordinaten>
  async function detect(locate, size, hooks = {}) {
    const attempts = attemptsFor(size);
    let words = [], lay = null;
    const rank = c => (c.via === 'header' ? 3 : c.via === 'squads' ? 2 : 1) * 10 + c.sides.length;
    for (let i = 0; i < attempts.length; i++) {
      if (hooks.cancelled && hooks.cancelled()) return null;
      if (hooks.onAttempt) hooks.onAttempt(i + 1, attempts.length);
      const a = attempts[i];
      words = words.concat(await locate(a.region, a.factor, a.psm, a.opts));
      const c = compute(words, size);
      if (!c) continue;
      if (!lay || rank(c) >= rank(lay)) lay = c;
      if (c.via === 'header' && (c.page === 'squad' || c.sides.length >= 3)) break;
      if (c.via === 'squads' && c.sides.length >= 3) break;
    }
    return lay;
  }

  // Steht in der Region überhaupt heller Text? (leere Squad-Spalten überspringen)
  function textShare(img, r) {
    let bright = 0, n = 0;
    for (let y = r.y; y < r.y + r.h; y++) {
      for (let x = r.x; x < r.x + r.w; x++) {
        const i = (y * img.width + x) * 4;
        const l = 0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2];
        if (l > 170) bright++;
        n++;
      }
    }
    return n ? bright / n : 0;
  }

  return { REF, REF_SQUAD, compute, detect, findHeader, findSlots, squadName, textShare, tagColumn, attemptsFor };
});
