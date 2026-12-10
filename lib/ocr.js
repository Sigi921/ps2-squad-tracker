'use strict';
// tesseract.js-Wrapper (läuft im Main-Prozess, komplett offline mit mitgelieferten Sprachdaten).

const path = require('path');
const fs = require('fs');
const os = require('os');
const zlib = require('zlib');

const WHITELIST = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789[](){}.';

function defaultLangPath() {
  try { return path.join(path.dirname(require.resolve('@tesseract.js-data/eng/package.json')), '4.0.0_best_int'); }
  catch (_) { return undefined; }
}

// tesseract.js hält unter Electron den lokalen Sprachpfad für eine URL und versucht, ihn per Netzwerk zu laden
// ("Only absolute URLs are supported"). Darum wird die Sprachdatei einmal entpackt in einen Cache-Ordner gelegt
// und von dort gelesen – das funktioniert in Node und in Electron und braucht kein Netzwerk.
function ensureLangData(srcDir, cacheDir, lang = 'eng') {
  const target = path.join(cacheDir, lang + '.traineddata');
  if (fs.existsSync(target) && fs.statSync(target).size > 1000000) return cacheDir;
  const src = path.join(srcDir || '', lang + '.traineddata.gz');
  if (!srcDir || !fs.existsSync(src)) throw new Error('OCR-Sprachdaten fehlen (npm install ausführen): ' + src);
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(target, zlib.gunzipSync(fs.readFileSync(src)));
  return cacheDir;
}

function createOcr({ createWorker, langPath = defaultLangPath(), cacheDir = path.join(os.tmpdir(), 'ps2-tracker-ocr') } = {}) {
  let worker = null;
  let starting = null;
  let queue = Promise.resolve();
  let paramKey = null;

  async function ensure() {
    if (worker) return worker;
    if (!starting) {
      starting = (async () => {
        ensureLangData(langPath, cacheDir);
        const w = await createWorker('eng', 1, { cachePath: cacheDir, cacheMethod: 'readOnly', gzip: false });
        await w.setParameters({ preserve_interword_spaces: '1' });
        worker = w;
        return w;
      })();
    }
    return starting;
  }

  // Liefert Zeilen mit Boxen: [{ text, bbox:{x0,y0,x1,y1}, words:[{text,conf,bbox}] }]
  // opts.psm: Seitenmodus ('6' Textblock, '11' verstreuter Text), opts.whitelist: erlaubte Zeichen ('' = alle)
  function recognize(png, opts = {}) {
    const psm = String(opts.psm || '6');
    const whitelist = opts.whitelist === undefined ? WHITELIST : opts.whitelist;
    const job = queue.then(async () => {
      const w = await ensure();
      const key = psm + '|' + whitelist;
      if (key !== paramKey) {
        await w.setParameters({ tessedit_pageseg_mode: psm, tessedit_char_whitelist: whitelist });
        paramKey = key;
      }
      const { data } = await w.recognize(Buffer.from(png), {}, { blocks: true });
      const lines = [];
      const blocks = data.blocks || [];
      for (const b of blocks) for (const p of b.paragraphs || []) for (const l of p.lines || []) {
        lines.push({
          text: l.text.replace(/\s+$/, ''),
          bbox: l.bbox,
          words: (l.words || []).map(x => ({ text: x.text, conf: x.confidence, bbox: x.bbox })),
        });
      }
      if (!lines.length && data.lines) {
        for (const l of data.lines) lines.push({ text: l.text.replace(/\s+$/, ''), bbox: l.bbox, words: (l.words || []).map(x => ({ text: x.text, conf: x.confidence, bbox: x.bbox })) });
      }
      return lines;
    });
    queue = job.catch(() => {});
    return job;
  }

  async function close() {
    if (worker) { try { await worker.terminate(); } catch (_) {} worker = null; starting = null; paramKey = null; }
  }

  return { recognize, close };
}

module.exports = { createOcr, ensureLangData, WHITELIST };
