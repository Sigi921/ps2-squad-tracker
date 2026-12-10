'use strict';
// OCR-tolerantes Namens-Matching: ähnlich aussehende Zeichen (1/l/I, 0/O, 5/S ...) kosten weniger.

const GROUPS = ['1liI|j', '0oOQD', '5sS', '8B', '6bG', '9gq', '4dA', '2zZ', 'ce', 'uv', 'nh', 'vw', 'rn'];
const GROUP_OF = {};
GROUPS.forEach((g, i) => { for (const ch of g) GROUP_OF[ch.toLowerCase()] = (GROUP_OF[ch.toLowerCase()] || []).concat(i); });

function subCost(a, b) {
  if (a === b) return 0;
  const la = a.toLowerCase(), lb = b.toLowerCase();
  if (la === lb) return 0;
  const ga = GROUP_OF[la], gb = GROUP_OF[lb];
  if (ga && gb && ga.some(x => gb.includes(x))) return 0.35;
  return 1;
}

function lev(a, b) {
  const m = a.length, n = b.length;
  let prev = new Array(n + 1), cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + subCost(a[i - 1], b[j - 1]));
    }
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}

// Nur Buchstaben/Ziffern behalten
function clean(s) { return String(s || '').replace(/[^A-Za-z0-9]/g, ''); }

// Wie gut passt Kandidat `cand` zum gelesenen Text `reading`?
// Der gelesene Text darf Müll am Anfang (Sterne/Icons, bis 2 Zeichen) und am Ende (BR-Icon, Entfernung) haben.
function nameScore(reading, cand, { truncated = false } = {}) {
  const r = clean(reading), c = clean(cand);
  if (r.length < 2 || !c.length) return 0;
  let best = Infinity, bestTail = 0;
  for (let skip = 0; skip <= 2 && skip < r.length; skip++) {
    const rs = r.slice(skip);
    const lo = truncated ? Math.max(1, rs.length) : Math.max(1, c.length - 2);
    const hi = truncated ? rs.length : Math.min(rs.length, c.length + 3);
    for (let k = lo; k <= hi; k++) {
      const target = truncated ? c.slice(0, Math.min(c.length, k + 1)) : c;
      const d = lev(rs.slice(0, k), target) + (skip ? 0.25 * skip : 0);
      if (d < best) { best = d; bestTail = rs.length - k; }
    }
  }
  if (!isFinite(best)) return 0;
  const denom = truncated ? Math.max(2, Math.min(c.length, r.length)) : c.length;
  let s = 1 - best / denom;
  if (!truncated) s -= Math.min(0.12, 0.02 * Math.max(0, bestTail - 1));
  return Math.max(0, Math.min(1, s));
}

function tagScore(read, alias) {
  const r = clean(read).toLowerCase(), a = clean(alias).toLowerCase();
  if (!r || !a) return 0;
  return Math.max(0, 1 - lev(r, a) / Math.max(r.length, a.length));
}

module.exports = { lev, clean, nameScore, tagScore, subCost };
