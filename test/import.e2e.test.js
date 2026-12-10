// Ende-zu-Ende: echter Screenshot -> Aufbereitung -> tesseract.js -> Parser -> Abgleich.
// Wird übersprungen, wenn tesseract.js/pngjs nicht installiert sind (npm install).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

let PNG, createWorker;
try { ({ PNG } = require('pngjs')); ({ createWorker } = require('tesseract.js')); } catch (_) { /* skip */ }

const Prep = require('../renderer/prep');
const { createOcr } = require('../lib/ocr');
const { analyze, locate } = require('../lib/importer');
const Layout = require('../renderer/layout');

const OWN = ['AskiiVS', 'Wh1tebe4rd', 'DerKatze', 'Bjoerek', 'Sigi9', 'MalloryKnocks', 'MasterR80', 'TiffyvomBerg',
  'Kerl2', 'Kaytar', 'DerSiggi1', 'MasterOhh', 'KingMotu', 'Schokomilch', 'Ch4DsX3n'];
const NOISE = ['Whitebread', 'Kater', 'Berk', 'Sigma', 'MasterChief', 'Malory', 'TiffanyBerg', 'Karl', 'Kayak', 'DerSigi', 'KingKong',
  'Schokoriegel', 'ChadSexton', 'AskewVS', 'Whiteboard', 'DerKater', 'Bjorn', 'MasterRoshi', 'Kingston'];
const roster = [...OWN, ...NOISE].map((name, i) => ({
  id: String(100 + i), name, faction: 2, online: true, sources: [OWN.includes(name) ? '[OWHQ]' : '[NOISE]'],
}));
// "Census" kennt zusätzlich Leute aus fremden Outfits
const CENSUS = [
  { id: '9001', name: 'co69la3', faction: 3, tag: 'DIGT' }, { id: '9002', name: 'BLAZEKTA2', faction: 1, tag: 'PSET' },
  { id: '9003', name: 'cobra77', faction: 1, tag: 'XYZ' }, { id: '9004', name: 'Blazer', faction: 2, tag: '' },
  ...roster.map(m => ({ id: m.id, name: m.name, faction: 2, tag: m.sources[0].slice(1, -1) })),
];
const client = {
  async searchPrefix(p) { return CENSUS.filter(c => c.name.toLowerCase().startsWith(p.toLowerCase())).slice(0, 50); },
};

function pngOf(im) {
  const p = new PNG({ width: im.width, height: im.height }); p.data = Buffer.from(im.data); return PNG.sync.write(p);
}

async function run(ocr, img, region, tagRegion, ctx = { roster, client }) {
  const mk = (r, f) => Prep.variants(img, r, f).map(v => ({ id: v.id, factor: v.factor, pad: v.pad, png: pngOf(v.image) }));
  return analyze({
    variants: mk(region, 5),
    tagVariants: tagRegion ? mk(tagRegion, 5).filter(v => v.id !== 'yellow') : [],
    region, tagRegion,
  }, { ocr, roster: ctx.roster, client: ctx.client });
}

// wie der Renderer: Ankersuche über Layout.detect
async function autoLayout(ocr, img) {
  const locateFn = (region, factor, psm, opts) => {
    const { image, pad } = Prep.locateImage(img, region, factor, opts || {});   // wie im Renderer
    return locate({ png: pngOf(image), region, factor, pad, psm }, { ocr });
  };
  const lay = await Layout.detect(locateFn, { width: img.width, height: img.height });
  assert.ok(lay, 'Spaltenköpfe nicht gefunden');
  for (const sd of lay.sides) sd.empty = Layout.textShare(img, sd.name) < 0.004;
  return lay;
}

const skip = !PNG || !createWorker;
const fixture = path.join(__dirname, 'fixtures', 'platoon.png');

test('Screenshot: Spalten werden automatisch gefunden, Namen erkannt', { skip, timeout: 240000 }, async () => {
  const png = PNG.sync.read(fs.readFileSync(fixture));
  const img = { data: png.data, width: png.width, height: png.height };
  const ocr = createOcr({ createWorker });
  try {
    const lay = await autoLayout(ocr, img);
    // Layout stimmt mit den von Hand ermittelten Werten überein (±8 px)
    const near = (a, b) => Math.abs(a - b) <= 8;
    assert.ok(near(lay.big.name.x, 835) && near(lay.big.name.y, 232), JSON.stringify(lay.big.name));
    console.log('Layout via', lay.via);
    assert.deepStrictEqual(lay.sides.map(x => x.label), ['BRAVO', 'CHARLIE', 'DELTA']);
    assert.ok(near(lay.sides[0].name.x, 1183), JSON.stringify(lay.sides[0]));
    assert.deepStrictEqual(lay.sides.map(x => x.empty), [false, true, true]);

    const a = await run(ocr, img, lay.big.name, lay.big.tag);
    const b = await run(ocr, img, lay.sides[0].name, null);
    const rows = [...a.rows, ...b.rows];
    const show = r => `${r.state.padEnd(4)} ${r.readings[0].padEnd(16)} -> ${(r.pick || r.candidates[0] || {}).name || '-'} ${(r.candidates[0] ? '(' + r.candidates[0].score.toFixed(2) + ')' : '')}`;
    console.log(rows.map(show).join('\n'));

    const top = r => (r.pick || r.candidates[0] || {}).name;
    const expectOk = ['Wh1tebe4rd', 'DerKatze', 'Bjoerek', 'MalloryKnocks', 'MasterR80', 'TiffyvomBerg', 'Kaytar', 'DerSiggi1', 'MasterOhh', 'KingMotu', 'Schokomilch'];
    for (const n of expectOk) assert.ok(rows.find(x => top(x) === n), n + ' nicht gefunden');
    // sichere Treffer dürfen nie falsch sein
    for (const r of rows.filter(x => x.state === 'ok')) assert.ok(OWN.includes(r.pick.name), 'falsch automatisch übernommen: ' + r.pick.name);
    const bl = rows.find(x => x.candidates.some(c => c.name === 'BLAZEKTA2'));
    assert.ok(bl, 'BLAZEKTA2 nicht als Vorschlag');
    assert.notStrictEqual(bl.state, 'ok');
    // schlecht lesbarer Name (co69la3) -> muss in die Rückfrage, nicht still falsch zugeordnet werden
    assert.ok(rows.some(x => x.state !== 'ok' && !x.candidates.some(c => c.name === 'BLAZEKTA2' || c.name === 'AskiiVS')), 'unlesbare Zeile fehlt');
    assert.strictEqual(rows.length, 16, 'Zeilenzahl');
  } finally { await ocr.close(); }
});


// ---- Neue Screenshots: Platoon-Seite (1912x1073) und Squad-Seite (zugeschnitten, mit CLASS-Spalte) ----
const OWN2 = ['sawvs', 'HadschiHalefOmar', 'MalloryKnoxx', 'AskiiVS', 'TiffyTheMonster', 'KingMotu', 'Wh1tebe4rd', 'Sigi9',
  'DerKatze', 'Bjoerek', 'MasterR80', 'Schokomilch', 'MallorKnox', 'Hadschi', 'KingMotz', 'Sawyer'];
const roster2 = OWN2.map((name, i) => ({ id: String(300 + i), name, faction: 2, online: true, sources: ['[DWHQ]'] }));
const CENSUS2 = [{ id: '9101', name: 'Ch40sX3n', faction: 2, tag: 'GNVS' }, { id: '9102', name: 'Kaytar', faction: 2, tag: 'DWHQ' },
  { id: '9103', name: 'Ch4osX3n', faction: 2, tag: '' }];
function mkClient2() {
  const c = { calls: 0 };
  c.findByNames = async names => { c.calls++; return CENSUS2.filter(x => names.includes(x.name.toLowerCase())); };
  c.searchPrefix = async p => { c.calls++; return CENSUS2.filter(x => x.name.toLowerCase().startsWith(p)); };
  return c;
}
const loadImg = file => { const png = PNG.sync.read(fs.readFileSync(path.join(__dirname, 'fixtures', file))); return { data: png.data, width: png.width, height: png.height }; };

test('Screenshot Platoon-Seite (1912x1073): Spaltenköpfe + Seiten-Squads gefunden, Namen richtig', { skip, timeout: 300000 }, async () => {
  const img = loadImg('platoon2.png');
  const ocr = createOcr({ createWorker });
  try {
    const lay = await autoLayout(ocr, img);
    assert.strictEqual(lay.page, 'platoon');
    const near = (a, b) => Math.abs(a - b) <= 8;
    assert.ok(near(lay.big.name.x, 837) && near(lay.big.name.y, 225), JSON.stringify(lay.big.name));
    assert.deepStrictEqual(lay.sides.map(x => x.label), ['BRAVO', 'CHARLIE', 'DELTA']);
    assert.deepStrictEqual(lay.sides.map(x => x.empty), [false, true, true]);

    const client2 = mkClient2();
    const ctx = { roster: roster2, client: client2 };
    const a = await run(ocr, img, lay.big.name, lay.big.tag, ctx);
    const b = await run(ocr, img, lay.sides[0].name, null, ctx);
    const rows = [...a.rows, ...b.rows];
    console.log(rows.map(r => `${r.state.padEnd(4)} ${r.readings[0].padEnd(18)} -> ${(r.pick || r.candidates[0] || {}).name}`).join('\n'));
    const okNames = rows.filter(r => r.state === 'ok').map(r => r.pick.name);
    for (const n of ['sawvs', 'HadschiHalefOmar', 'AskiiVS', 'TiffyTheMonster', 'KingMotu', 'Wh1tebe4rd', 'Sigi9', 'Kaytar']) {
      assert.ok(okNames.includes(n), n + ' nicht sicher erkannt');
    }
    // MalloryKnoxx (graue Schrift) ist neben den Doppelgängern im Test-Roster nicht eindeutig -> Rückfrage ist okay, aber er muss Vorschlag Nr. 1 sein
    const mk = rows.find(r => (r.pick || r.candidates[0] || {}).name === 'MalloryKnoxx');
    assert.ok(mk, 'MalloryKnoxx fehlt');
    // Ch40sX3n (Seiten-Squad, klein und schräg gedruckt) wird oft verlesen: entweder als Vorschlag oder als offene Zeile (dann tippt man den Namen ein) –
    // aber nie still falsch zugeordnet (siehe Prüfung der sicheren Treffer unten)
    const ch = rows.find(r => r.candidates.some(c => c.name === 'Ch40sX3n')) || rows.find(r => r.state === 'none');
    assert.ok(ch, 'Zeile von Ch40sX3n fehlt');
    assert.strictEqual(rows.length, 10);
    for (const r of rows.filter(x => x.state === 'ok')) assert.ok([...OWN2, 'Kaytar', 'Ch40sX3n'].includes(r.pick.name), 'falsch übernommen: ' + r.pick.name);
    assert.ok(client2.calls <= 8, 'zu viele Census-Abfragen: ' + client2.calls);   // unter dem 10/min-Limit; Roster-Treffer kosten nichts
  } finally { await ocr.close(); }
});

test('Screenshot Squad-Seite (CLASS-Spalte, breite Namen): Seitentyp erkannt, alle 9 Namen richtig', { skip, timeout: 300000 }, async () => {
  const img = loadImg('squad.png');
  const ocr = createOcr({ createWorker });
  try {
    const lay = await autoLayout(ocr, img);
    assert.strictEqual(lay.page, 'squad');
    assert.deepStrictEqual(lay.sides, []);
    assert.ok(Math.abs(lay.big.name.x - 188) <= 8 && lay.big.name.w >= 240, JSON.stringify(lay.big.name));

    const client2 = mkClient2();
    const res = await run(ocr, img, lay.big.name, lay.big.tag, { roster: roster2, client: client2 });
    console.log(res.rows.map(r => `${r.state.padEnd(4)} ${r.readings[0].padEnd(18)} -> ${(r.pick || r.candidates[0] || {}).name} tag:${r.tagReadings}`).join('\n'));
    assert.strictEqual(res.rows.length, 9);
    const names = res.rows.map(r => (r.pick || r.candidates[0] || {}).name);
    for (const n of ['sawvs', 'HadschiHalefOmar', 'MalloryKnoxx', 'AskiiVS', 'TiffyTheMonster', 'KingMotu', 'Wh1tebe4rd', 'Ch40sX3n', 'Sigi9']) {
      assert.ok(names.includes(n), n + ' nicht gefunden');
    }
    for (const r of res.rows) assert.ok(r.state === 'ok', `${r.readings[0]} -> ${r.state}`);   // auch der Fremd-Outfit-Spieler (GNVS) ohne Rückfrage
    assert.ok(client2.calls <= 2, 'zu viele Census-Abfragen: ' + client2.calls);
  } finally { await ocr.close(); }
});
