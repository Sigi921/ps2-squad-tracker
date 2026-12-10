'use strict';
// Screenshot-Import: OCR (mehrere Durchläufe) -> Zeilen -> Abgleich mit Roster/Census.

const { parsePasses, attachTags } = require('./parse');
const { resolveRows } = require('./resolve');

// payload: { variants:[{id,factor,pad,png}], tagVariants:[...], region:{x,y,w,h}, tagRegion:{x,y,w,h}|null }
async function analyze(payload, { ocr, roster, client, onProgress = () => {}, budget }) {
  const jobs = [
    ...payload.variants.map(v => ({ ...v, kind: 'name', region: payload.region })),
    ...(payload.tagRegion ? (payload.tagVariants || []).map(v => ({ ...v, kind: 'tag', region: payload.tagRegion })) : []),
  ];
  const namePasses = [], tagPasses = [];
  let n = 0;
  for (const j of jobs) {
    onProgress({ phase: 'ocr', done: n, total: jobs.length });
    const lines = await ocr.recognize(j.png);
    (j.kind === 'name' ? namePasses : tagPasses).push({ id: j.id, factor: j.factor, pad: j.pad, region: j.region, lines });
    n++;
  }
  onProgress({ phase: 'ocr', done: n, total: jobs.length });

  const { rows, pitch } = parsePasses(namePasses);
  attachTags(rows, tagPasses, pitch);
  const resolved = await resolveRows(rows, { roster, client, onProgress, budget });
  return { rows: resolved, pitch, stats: resolved.stats || { batch: 0, prefix: 0 } };
}

// Sucht Ankerwörter (OUTFIT, LOCATION, Squad-Namen) in einem vergrößerten Bildausschnitt.
// payload: { png, region:{x,y,w,h}, factor, pad } -> Wörter in Originalkoordinaten
async function locate(payload, { ocr }) {
  const lines = await ocr.recognize(payload.png, { psm: payload.psm || '11', whitelist: '' });
  const f = payload.factor, pad = payload.pad || 0, r = payload.region;
  const words = [];
  for (const l of lines) for (const w of l.words || []) {
    words.push({
      text: w.text, conf: w.conf,
      x0: r.x + (w.bbox.x0 - pad) / f, y0: r.y + (w.bbox.y0 - pad) / f,
      x1: r.x + (w.bbox.x1 - pad) / f, y1: r.y + (w.bbox.y1 - pad) / f,
    });
  }
  return words;
}

module.exports = { analyze, locate };
