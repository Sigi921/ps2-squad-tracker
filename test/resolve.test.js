const test = require('node:test');
const assert = require('node:assert');
const { nameScore } = require('../lib/fuzzy');
const { parsePasses, isHeader } = require('../lib/parse');
const { resolveRows, manualSearch } = require('../lib/resolve');

const line = (text, y, conf = 60) => ({ text, bbox: { x0: 0, y0: y - 8, x1: 100, y1: y + 8 }, words: [{ text, conf }] });
const pass = (id, texts, y0 = 30) => ({ id, factor: 1, pad: 0, region: { x: 0, y: 0, w: 100, h: 400 }, lines: texts.map((t, i) => line(t, y0 + i * 32)) });

test('Fuzzy: OCR-Verwechslungen (1/l, 4/d, 0/O) werden toleriert, Fremde nicht', () => {
  assert.ok(nameScore('Whltebedrd', 'Wh1tebe4rd') > 0.85);
  assert.ok(nameScore('Whltebedrd', 'Whitebread') < nameScore('Whltebedrd', 'Wh1tebe4rd'));
  assert.ok(nameScore('xyzzy', 'Kaytar') < 0.3);
  assert.ok(nameScore('Schokomil..', 'Schokomilch', { truncated: true }) > 0.8);
});

test('Parser: Kopfzeilen und Zähler werden verworfen, Lesungen pro Zeile gebündelt', () => {
  assert.ok(isHeader('SPADE...') && isHeader('(3)') && isHeader('DIAMONDS(5)'));
  assert.ok(!isHeader('Schokomil..'));
  const { rows } = parsePasses([
    pass('a', ['Kaytar', 'SPADE...', 'DerSigeil']),
    pass('b', ['Keytar', 'SPADE...', 'OerSiggil']),
    pass('c', ['Kaytor', '(3)', 'DerSiggil']),
  ]);
  assert.strictEqual(rows.length, 2);
  assert.strictEqual(rows[0].readings.length, 3);
});

test('Resolver: eindeutige Roster-Treffer auto, Mehrdeutiges fragt nach, Unbekanntes nie automatisch', async () => {
  const roster = [
    { id: '1', name: 'Kaytar', faction: 2, sources: ['[OWHQ]'] },
    { id: '2', name: 'Whitebread', faction: 2, sources: ['[OWHQ]'] },
    { id: '3', name: 'Whitebreed', faction: 2, sources: ['[OWHQ]'] },
  ];
  const client = { searchPrefix: async p => (p.startsWith('xen') ? [{ id: '7', name: 'Xenon77', faction: 1, tag: 'DIGT' }] : []) };
  const { rows } = parsePasses([
    pass('a', ['Keytar', 'Whitebread', 'Xenon7']), pass('b', ['Kaytor', 'Whitebread', 'Xenon77']), pass('c', ['Kaytar', 'Whitebread', 'Xenonl7']),
  ]);
  const res = await resolveRows(rows, { roster, client });
  assert.strictEqual(res[0].state, 'ok'); assert.strictEqual(res[0].pick.name, 'Kaytar');
  assert.strictEqual(res[1].state, 'ok'); assert.strictEqual(res[1].pick.name, 'Whitebread'); // exakter Treffer schlägt Whitebreed
  assert.strictEqual(res[2].state, 'ask'); assert.strictEqual(res[2].candidates[0].name, 'Xenon77');
  assert.strictEqual(res[2].candidates[0].tag, 'DIGT');
  assert.strictEqual(res[2].pick, null);
});

test('Resolver: nichts Passendes -> state none', async () => {
  const { rows } = parsePasses([pass('a', ['Qqqqzzz']), pass('b', ['Qqqqzzx'])]);
  const res = await resolveRows(rows, { roster: [{ id: '1', name: 'Kaytar', faction: 2, sources: [] }], client: { searchPrefix: async () => [] } });
  assert.strictEqual(res[0].state, 'none');
});

test('manualSearch: exakter Name (auch mit [TAG]-Präfix), sonst Vorschläge', async () => {
  const client = {
    findCharacterFull: async n => (n.toLowerCase() === 'co69la3' ? { id: '9', name: 'co69la3', faction: 3, tag: 'DIGT' } : null),
    searchPrefix: async () => [{ id: '5', name: 'cobra77', faction: 1, tag: '' }, { id: '6', name: 'co69xyz', faction: 1, tag: '' }],
  };
  const a = await manualSearch(client, '[DIGT] co69la3');
  assert.strictEqual(a[0].name, 'co69la3');
  const b = await manualSearch(client, 'co69lx');
  assert.strictEqual(b[0].name, 'co69xyz');
});

test('Resolver: offene Zeilen gehen in EINER Sammelabfrage raus; mehrfach exakt gelesene Census-Namen brauchen keine Rückfrage', async () => {
  const calls = { batch: [], prefix: [] };
  const known = [{ id: '9', name: 'Ch40sX3n', faction: 2, tag: 'GNVS' }, { id: '8', name: 'Kaytar', faction: 2, tag: 'DWHQ' }];
  const client = {
    findByNames: async n => { calls.batch.push(n); return known.filter(c => n.includes(c.name.toLowerCase())); },
    searchPrefix: async p => { calls.prefix.push(p); return []; },
  };
  const { rows } = parsePasses([
    pass('a', ['Ch40sX3n', 'Kaytar', 'Qxqxq']), pass('b', ['Ch40sX3n', 'Kaytar', 'Qxqxz']), pass('c', ['Chd0sX3n', 'Kaytor', 'Qxqzz']),
  ]);
  rows[0].tagReadings = ['GNVS'];
  const res = await resolveRows(rows, { roster: [], client });
  assert.strictEqual(calls.batch.length, 1, 'genau eine Sammelabfrage');
  assert.strictEqual(res[0].state, 'ok'); assert.strictEqual(res[0].pick.name, 'Ch40sX3n'); assert.strictEqual(res[0].pick.source, 'census');
  assert.strictEqual(res[1].state, 'ok'); assert.strictEqual(res[1].pick.name, 'Kaytar');      // kein Tag gelesen -> trotzdem sicher
  assert.strictEqual(res[2].state, 'none');
  assert.ok(calls.prefix.length <= 3, 'Präfixsuche nur für die ungelöste Zeile: ' + calls.prefix.length);
  assert.strictEqual(res.stats.batch, 1);
});

test('Resolver: passt der gelesene Outfit-Tag nicht zum Census-Treffer, wird nachgefragt', async () => {
  const client = { findByNames: async () => [{ id: '8', name: 'Kaytar', faction: 2, tag: 'DWHQ' }], searchPrefix: async () => [] };
  const { rows } = parsePasses([pass('a', ['Kaytar']), pass('b', ['Kaytar']), pass('c', ['Kaytar'])]);
  rows[0].tagReadings = ['PSET'];
  const res = await resolveRows(rows, { roster: [], client });
  assert.strictEqual(res[0].state, 'ask');
  assert.strictEqual(res[0].candidates[0].name, 'Kaytar');
});

test('Resolver: Roster-Treffer lösen KEINE Abfrage aus; Präfixsuchen sind pro Import gedeckelt', async () => {
  let any = 0;
  const roster = [{ id: '1', name: 'Kaytar', faction: 2, sources: ['[OWHQ]'] }];
  const spy = { findByNames: async () => { any++; return []; }, searchPrefix: async () => { any++; return []; } };
  const a = parsePasses([pass('a', ['Kaytar']), pass('b', ['Kaytar']), pass('c', ['Keytar'])]);
  const r1 = await resolveRows(a.rows, { roster, client: spy });
  assert.strictEqual(r1[0].state, 'ok'); assert.strictEqual(any, 0, 'nichts abgefragt');

  const prefix = [];
  const client = { findByNames: async () => [], searchPrefix: async p => { prefix.push(p); return []; } };
  const names = ['Aaaaaa', 'Bbbbbb', 'Cccccc', 'Dddddd', 'Eeeeee', 'Ffffff', 'Gggggg', 'Hhhhhh', 'Iiiiii', 'Jjjjjj'];
  const { rows } = parsePasses([pass('a', names), pass('b', names)]);
  const res = await resolveRows(rows, { roster: [], client });
  assert.strictEqual(res.length, 10);
  assert.ok(prefix.length <= 6, 'Präfixsuchen: ' + prefix.length);
  assert.ok(res.every(r => r.state === 'none'));
});

test('Resolver: Präfix-Budget wird reihum verteilt und gilt über mehrere Aufrufe gemeinsam', async () => {
  const { createBudget } = require('../lib/resolve');
  const seen = [];
  const client = { findByNames: async () => [], searchPrefix: async p => { seen.push(p); return []; } };
  const names = ['Qwerty', 'Zxcvbn', 'Mnbvcx'];
  const budget = createBudget(4, 60000);
  const a = parsePasses([pass('a', names), pass('b', names)]).rows;
  await resolveRows(a, { roster: [], client, budget });
  // erst je eine Suche für jede der 3 Zeilen, dann nur noch 1 weitere -> 4 insgesamt
  assert.strictEqual(seen.length, 4);
  assert.deepStrictEqual(seen.slice(0, 3), ['qwer', 'zxcv', 'mnbv']);
  // zweiter Aufruf mit demselben Budget: nichts mehr frei
  await resolveRows(parsePasses([pass('a', ['Poiuyt']), pass('b', ['Poiuyt'])]).rows, { roster: [], client, budget });
  assert.strictEqual(seen.length, 4);
});
