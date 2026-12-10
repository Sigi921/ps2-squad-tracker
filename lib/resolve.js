'use strict';
// Ordnet gelesene Namen echten Spielern zu. So wenig Census-Abfragen wie möglich:
//   1. Roster (eigene/geladene Outfits) – lokal, ohne Abfrage.
//   2. Für alles Offene EINE gesammelte Namensabfrage (exakte Namen aus den OCR-Lesungen).
//   3. Nur wo danach noch nichts Passendes steht: Präfixsuche (wenige, gedeckelt).
// Ergebnis pro Zeile: state 'ok' (sicher), 'ask' (Rückfrage mit Vorschlägen) oder 'none' (nichts gefunden).

const { nameScore, tagScore, clean } = require('./fuzzy');

const AUTO_MIN = 0.78;     // ab hier automatisch übernehmen (Roster-Treffer)
const AUTO_MARGIN = 0.10;  // und deutlich besser als der Zweitplatzierte
const SUGGEST_MIN = 0.45;
const NEEDY_BELOW = 0.8;   // gibt es schon einen Kandidaten mit mindestens diesem Wert, lohnt keine Präfixsuche mehr
const MAX_PREFIX_QUERIES_PER_ROW = 3;
const MAX_PREFIX_QUERIES_TOTAL = 6;   // pro Minute (zusammen mit den Sammelabfragen bleibt es unter 10 Abfragen/Min)
const EXACT_READINGS = 2;  // so viele Lesungen müssen einen Census-Namen exakt treffen, damit er ohne Rückfrage übernommen wird

// Abfrage-Budget für Präfixsuchen. Wird von mehreren resolveRows-Aufrufen gemeinsam genutzt (ein Screenshot besteht aus
// mehreren Bereichen), damit zusammen nicht mehr als `limit` Suchen pro `windowMs` rausgehen.
function createBudget(limit = MAX_PREFIX_QUERIES_TOTAL, windowMs = 60000, now = Date.now) {
  const stamps = [];
  return {
    take() {
      const t = now();
      while (stamps.length && t - stamps[0] >= windowMs) stamps.shift();
      if (stamps.length >= limit) return false;
      stamps.push(t);
      return true;
    },
  };
}

function memberTag(m) {
  const t = (m.sources || []).find(s => /^\[.*\]$/.test(s));
  return t ? t.slice(1, -1) : (m.tag || '');
}

function scoreCandidate(row, cand) {
  const scores = row.readings.map(r => nameScore(r.text, cand.name, { truncated: row.truncated }));
  const top = Math.max(0, ...scores);
  const support = scores.filter(s => s >= 0.7).length;
  let s = top + 0.03 * Math.max(0, Math.min(support, 4) - 1);
  const tag = cand.tag || '';
  if (tag && (row.tagReadings || []).some(t => tagScore(t, tag) >= 0.5)) s += 0.05;
  return s; // bewusst nicht gedeckelt, damit der Abstand zum Zweitplatzierten stimmt
}

// Wie viele Lesungen geben den Namen Zeichen für Zeichen exakt wieder (Groß-/Kleinschreibung egal)?
function exactSupport(row, cand) {
  if (row.truncated) return 0;
  const c = clean(cand.name).toLowerCase();
  return row.readings.filter(r => clean(r.text).toLowerCase() === c).length;
}

// Suchpräfixe: erst der Anfang JEDER Lesung (so überlebt eine verlesene Lesung), dann die um 1 Zeichen verschobenen
// (falls vorn ein Icon als Buchstabe gelesen wurde).
function prefixesFor(row) {
  const list = [...row.readings].sort((a, b) => (b.conf || 0) - (a.conf || 0));
  const out = [];
  for (let skip = 0; skip <= 1; skip++) {
    for (const r of list) {
      const p = clean(r.text).toLowerCase().slice(skip, skip + 4);
      if (p.length >= 3 && !out.includes(p)) out.push(p);
    }
  }
  return out;
}

// Namen für die Sammelabfrage: die besten Lesungen jeder offenen Zeile
function exactNamesFor(row) {
  if (row.truncated) return [];
  const list = [...row.readings].sort((a, b) => (b.conf || 0) - (a.conf || 0)).slice(0, 4);
  return list.map(r => clean(r.text).toLowerCase()).filter(n => n.length >= 3 && n.length <= 32);
}

async function resolveRows(rows, {
  roster = [], client = null, onProgress = () => {},
  budget = createBudget(MAX_PREFIX_QUERIES_TOTAL, Infinity),
} = {}) {
  const members = roster.map(m => ({ id: m.id, name: m.name, faction: m.faction, tag: memberTag(m), source: 'roster' }));
  const stats = { batch: 0, prefix: 0 };

  // 1) Roster – ohne Abfrage
  const st = rows.map(row => {
    const byId = new Map();
    for (const m of members) {
      const score = scoreCandidate(row, m);
      if (score >= SUGGEST_MIN) byId.set(m.id, { ...m, score });
    }
    const cands = [...byId.values()].sort((a, b) => b.score - a.score);
    const [c1, c2] = cands;
    const sure = !!(c1 && c1.score >= AUTO_MIN && (!c2 || c1.score - c2.score >= AUTO_MARGIN));
    return { row, byId, sure };
  });
  const open = st.filter(x => !x.sure);
  const total = rows.length;
  onProgress({ phase: 'resolve', done: 0, total });

  if (client && open.length) {
    // 2) Eine Sammelabfrage für alle offenen Zeilen
    if (typeof client.findByNames === 'function') {
      const names = [...new Set(open.flatMap(x => exactNamesFor(x.row)))];
      if (names.length) {
        let found = [];
        try { stats.batch++; found = await client.findByNames(names); } catch (_) { found = []; }
        for (const x of open) {
          for (const c of found) {
            if (x.byId.has(c.id)) continue;
            const score = scoreCandidate(x.row, c);
            if (score >= SUGGEST_MIN) x.byId.set(c.id, { ...c, score, source: 'census' });
          }
        }
      }
    }

    // 3) Präfixsuche nur für Zeilen ohne brauchbaren Kandidaten. Reihum (erst je 1 Suche für jede Zeile, dann die 2. …),
    //    damit das Budget gerecht verteilt wird und nicht die ersten Zeilen alles aufbrauchen.
    const needy = open.filter(x => Math.max(0, ...[...x.byId.values()].map(c => c.score)) < NEEDY_BELOW);
    const lists = new Map(needy.map(x => [x, prefixesFor(x.row)]));
    const cache = new Map();
    let exhausted = false;
    for (let round = 0; round < MAX_PREFIX_QUERIES_PER_ROW && !exhausted; round++) {
      for (const x of needy) {
        const p = lists.get(x)[round];
        if (!p) continue;
        if (!cache.has(p)) {
          if (!budget.take()) { exhausted = true; break; }
          stats.prefix++;
          try { cache.set(p, await client.searchPrefix(p, 50)); } catch (_) { cache.set(p, []); }
        }
        for (const c of cache.get(p)) {
          if (x.byId.has(c.id)) continue;
          const score = scoreCandidate(x.row, c);
          if (score >= SUGGEST_MIN) x.byId.set(c.id, { ...c, score, source: 'census' });
        }
      }
    }
  }

  // 4) Entscheiden
  const out = st.map((x, i) => {
    const cands = [...x.byId.values()].sort((a, b) => b.score - a.score);
    const [c1, c2] = cands;
    let sure = x.sure;
    if (!sure && c1 && c1.source === 'census' && exactSupport(x.row, c1) >= EXACT_READINGS && (!c2 || c1.score - c2.score >= AUTO_MARGIN)) {
      // Census-Name wurde mehrfach exakt gelesen. Stimmt auch der Outfit-Tag (falls gelesen)?
      const tagReads = x.row.tagReadings || [];
      sure = !c1.tag || !tagReads.length || tagReads.some(t => tagScore(t, c1.tag) >= 0.5);
    }
    const state = sure ? 'ok' : cands.length ? 'ask' : 'none';
    return {
      id: 'row' + (i + 1),
      ym: x.row.ym, y0: x.row.y0, y1: x.row.y1,
      readings: x.row.readings.map(r => r.text),
      tagReadings: x.row.tagReadings || [],
      truncated: !!x.row.truncated,
      state,
      pick: sure ? { ...cands[0], score: Math.min(1, cands[0].score) } : null,
      candidates: cands.slice(0, 6).map(c => ({ ...c, score: Math.min(1, c.score) })),
    };
  });
  onProgress({ phase: 'resolve', done: total, total });
  out.stats = stats;
  return out;
}

// Manuelle Suche aus dem Rückfrage-Fenster: exakter Name, sonst Präfix-Vorschläge
async function manualSearch(client, text) {
  const name = String(text || '').trim().replace(/^\[[^\]]*\]\s*/, '');
  if (clean(name).length < 2) return [];
  const exact = await client.findCharacterFull(name);
  if (exact) return [{ ...exact, score: 1, source: 'census' }];
  const list = await client.searchPrefix(clean(name).slice(0, 5), 20);
  return list
    .map(c => ({ ...c, score: nameScore(name, c.name), source: 'census' }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);
}

module.exports = { resolveRows, manualSearch, scoreCandidate, memberTag, exactSupport, createBudget, AUTO_MIN, MAX_PREFIX_QUERIES_TOTAL };
