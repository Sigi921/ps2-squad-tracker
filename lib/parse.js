'use strict';
// Macht aus den OCR-Zeilen mehrerer Durchläufe eine Liste von Zeilen (= Spieler) mit mehreren Lesungen.

const { clean } = require('./fuzzy');

const HEADER = /^(diamo\w*|spade\w*|heart\w*|club\w*)\.{2,}$/i;
const HEADER_EXACT = /^(diamonds?|spades?|hearts?|clubs?)\d{0,2}$/i;

// Kopfzeilen der Squad-Gruppen ("DIAMONDS [5]", "SPADES (3)", "HEARTS...") – auch stark verlesen ("I0S(5)")
const COUNT = /[\[(]\s*[0-9OIlSB]{1,2}\s*[\])]/;

function isHeader(text) {
  const t = String(text).replace(/\s+/g, '');
  const c = clean(t);
  return HEADER.test(t) || HEADER_EXACT.test(c) || /^\(?\d{1,2}\)?$/.test(t) || COUNT.test(t);
}

// pass: { id, factor, pad, region:{x,y,w,h}, lines:[{text,bbox,words}] }  (bbox in Pixeln des aufbereiteten Bildes)
function collectReadings(passes) {
  const out = [];
  for (const p of passes) {
    for (const l of p.lines) {
      const text = String(l.text || '').trim();
      if (!text) continue;
      const y0 = p.region.y + (l.bbox.y0 - p.pad) / p.factor;
      const y1 = p.region.y + (l.bbox.y1 - p.pad) / p.factor;
      const conf = l.words && l.words.length ? Math.max(...l.words.map(w => w.conf || 0)) : 0;
      out.push({ text, variant: p.id, conf, y0, y1, ym: (y0 + y1) / 2, header: isHeader(text) });
    }
  }
  return out.sort((a, b) => a.ym - b.ym);
}

function median(a) { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; }

function clusterRows(readings, tolOverride) {
  // Zeilenabstand schätzen: Median der Abstände aufeinanderfolgender Lesungen derselben Variante
  const byVar = {};
  for (const r of readings) (byVar[r.variant] = byVar[r.variant] || []).push(r.ym);
  let best = [];
  for (const v of Object.values(byVar)) if (v.length > best.length) best = v;
  const gaps = [];
  for (let i = 1; i < best.length; i++) gaps.push(best[i] - best[i - 1]);
  const pitch = median(gaps.filter(g => g > 4)) || 30;
  const tol = tolOverride || Math.max(6, pitch * 0.4);

  const rows = [];
  for (const r of readings) {
    const last = rows[rows.length - 1];
    if (last && Math.abs(r.ym - last.ym) <= tol) {
      last.readings.push(r);
      last.ym = last.readings.reduce((s, x) => s + x.ym, 0) / last.readings.length;
      last.y0 = Math.min(last.y0, r.y0); last.y1 = Math.max(last.y1, r.y1);
    } else {
      rows.push({ ym: r.ym, y0: r.y0, y1: r.y1, readings: [r] });
    }
  }
  return { rows, pitch };
}

// Gültige Spielerzeilen: keine Kopfzeilen, mindestens 2 brauchbare Lesungen
function playerRows(rows) {
  const out = [];
  for (const row of rows) {
    const good = row.readings.filter(r => !r.header && clean(r.text).length >= 3);
    if (good.length < 2) continue;
    out.push({
      ym: row.ym, y0: row.y0, y1: row.y1,
      readings: good.map(r => ({ text: r.text, variant: r.variant, conf: r.conf })),
      truncated: good.some(r => /\.\.$/.test(r.text.trim())),
    });
  }
  return out;
}

function parsePasses(passes) {
  const { rows, pitch } = clusterRows(collectReadings(passes));
  return { rows: playerRows(rows), pitch };
}

// Tag-Lesungen (aus der Spalte links neben den Namen) einer Zeile zuordnen
function attachTags(rows, tagPasses, pitch) {
  if (!tagPasses || !tagPasses.length) return rows;
  const tagReadings = collectReadings(tagPasses).filter(r => !r.header);
  for (const row of rows) {
    row.tagReadings = tagReadings
      .filter(r => Math.abs(r.ym - row.ym) <= pitch * 0.45)
      .map(r => clean(r.text)).filter(t => t.length >= 2);
  }
  return rows;
}

module.exports = { parsePasses, attachTags, isHeader, collectReadings, clusterRows, playerRows };
