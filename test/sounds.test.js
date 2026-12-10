'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const S = require('../renderer/sounds');
const C = require('../lib/soundcfg');
const { ConfigStore } = require('../lib/store');
const { createObsServer } = require('../lib/obs');

// ---- Fake-WebAudio: zeichnet auf, was eingeplant wird
function fakeCtx() {
  const log = { osc: [], bufSrc: [], gains: [] };
  const param = () => ({ value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {} });
  const node = () => ({ connect() {}, disconnect() {} });
  const ctx = {
    currentTime: 10, sampleRate: 8000, state: 'running', destination: node(),
    createGain() { const g = { ...node(), gain: param() }; log.gains.push(g); return g; },
    createOscillator() { const o = { ...node(), frequency: param(), type: '', started: null, stopped: null, start(t) { this.started = t; }, stop(t) { this.stopped = t; } }; log.osc.push(o); return o; },
    createBufferSource() { const b = { ...node(), buffer: null, started: null, stopped: null, start(t) { this.started = t; }, stop(t) { this.stopped = t; } }; log.bufSrc.push(b); return b; },
    createDynamicsCompressor() { return { ...node(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() }; },
    createBiquadFilter() { return { ...node(), frequency: param(), Q: param() }; },
    createBuffer(ch, len) { return { getChannelData: () => new Float32Array(len), duration: len / 8000 }; },
    decodeAudioData(ab, ok) { ok({ duration: ab.byteLength / 100 }); },
  };
  return { ctx, log };
}
const timers = () => { const q = []; return { set: (fn, ms) => q.push({ fn, ms }), q }; };

const base = () => C.normalizeSounds({});

test('Standardwerte und Bereinigung', () => {
  const n = C.normalizeSounds({ volume: 5, maxParallel: 99, players: { a: 'b:alarm', b: 'quatsch', c: 'none' }, defaultSound: 'x', settings: { 'b:alarm': { repeats: 99, seconds: -3, volume: 9 }, 'zzz': { repeats: 2 } },
    custom: [{ id: 'c:../../etc', name: 'x', file: 'a.mp3' }, { id: 'c:0123456789ab', name: '<b>Hi</b>', file: '../x.mp3' }, { id: 'c:0123456789ab', name: 'Ok', file: 'ok.wav' }] });
  assert.equal(n.volume, 1);
  assert.equal(n.maxParallel, 16);
  assert.deepEqual(n.players, { a: 'b:alarm', c: 'none' });
  assert.equal(n.defaultSound, null);
  assert.deepEqual(n.settings, { 'b:alarm': { repeats: 20, seconds: 0, volume: 2 } });
  assert.deepEqual(n.custom, [{ id: 'c:0123456789ab', name: 'Ok', file: 'ok.wav' }]);
});

test('Sound pro Spieler: eigener > Standard > keiner; "none" schaltet stumm', () => {
  let s = C.patchGeneral(base(), { defaultSound: 'b:gong' });
  s = C.setPlayer(s, 'p1', 'b:alarm');
  s = C.setPlayer(s, 'p2', 'none');
  assert.equal(S.soundForPlayer(s, 'p1').id, 'b:alarm');
  assert.equal(S.soundForPlayer(s, 'p2'), null);
  assert.equal(S.soundForPlayer(s, 'p3').id, 'b:gong');
  assert.equal(S.soundForPlayer(C.patchGeneral(s, { enabled: false }), 'p1'), null);
  assert.equal(S.soundForPlayer(base(), 'p1'), null);
  s = C.setPlayer(s, 'p1', null);
  assert.equal(S.soundForPlayer(s, 'p1').id, 'b:gong');
});

test('Einstellungen fließen in die Wiedergabe-Beschreibung ein (Master × Sound)', () => {
  let s = C.patchGeneral(base(), { volume: 0.5 });
  s = C.setSetting(s, 'b:alarm', 'volume', 1.5);
  s = C.setSetting(s, 'b:alarm', 'seconds', '2.5');
  s = C.setSetting(s, 'b:alarm', 'repeats', 3.4);
  s = C.setSetting(s, 'b:alarm', 'gapMs', 100);
  const spec = S.resolveSpec(s, 'b:alarm');
  assert.equal(spec.volume, 0.75);
  assert.equal(spec.seconds, 2.5);
  assert.equal(spec.repeats, 3);
  assert.equal(spec.gapMs, 100);
  s = C.resetSetting(s, 'b:alarm');
  assert.equal(S.resolveSpec(s, 'b:alarm').repeats, 1);
  assert.equal(S.resolveSpec(s, 'b:gibtsnicht'), null);
});

test('Engine: Wiederholungen, Länge und Pause werden eingeplant', async () => {
  const { ctx, log } = fakeCtx();
  const t = timers();
  const e = S.createEngine({ ctxFactory: () => ctx, setTimer: t.set });
  const nat = S.naturalDuration(S.builtinById('b:ping2'));
  let s = C.setSetting(C.setSetting(base(), 'b:ping2', 'repeats', 3), 'b:ping2', 'gapMs', 500);
  const r = await e.play('p1', S.resolveSpec(s, 'b:ping2'));
  assert.equal(r.repeats, 3);
  assert.ok(Math.abs(r.duration - (3 * nat + 2 * 0.5)) < 1e-9);
  // 2 Töne × 3 Wiederholungen
  assert.equal(log.osc.length, 6);
  const starts = [...new Set(log.osc.map(o => +(o.started - 10.03).toFixed(3)))];
  assert.deepEqual(starts.filter((x, i) => i % 2 === 0).slice(0, 3), [0, +(nat + 0.5).toFixed(3), +(2 * (nat + 0.5)).toFixed(3)].map(x => +x.toFixed(3)).slice(0, 3));
  assert.deepEqual(e.activeKeys(), ['p1']);
});

test('Engine: Länge kürzt – Töne nach dem Limit werden gar nicht erst gestartet', async () => {
  const { ctx, log } = fakeCtx();
  const e = S.createEngine({ ctxFactory: () => ctx, setTimer: timers().set });
  const s = C.setSetting(base(), 'b:alarm', 'seconds', 0.5);      // Alarm: 6 Töne à 0,16 s = ~0,93 s
  const r = await e.play('x', S.resolveSpec(s, 'b:alarm'));
  assert.ok(Math.abs(r.duration - 0.5) < 1e-9);
  assert.equal(log.osc.length, 4);                                  // 0, .16, .32, .48 beginnen vor 0,5 s
  assert.ok(log.osc.every(o => o.stopped <= 10.03 + 0.5 + 0.031));
});

test('Engine: Stop, Neustart pro Spieler und Limit gleichzeitiger Sounds', async () => {
  const { ctx } = fakeCtx();
  const t = timers();
  const e = S.createEngine({ ctxFactory: () => ctx, setTimer: t.set });
  const s = C.patchGeneral(base(), { maxParallel: 2 });
  const spec = id => S.resolveSpec(s, id);
  await e.play('a', spec('b:gong'));
  await e.play('b', spec('b:gong'));
  await e.play('a', spec('b:alarm'));                 // gleicher Spieler: ersetzt, kein dritter
  assert.deepEqual(e.activeKeys().sort(), ['a', 'b']);
  await e.play('c', spec('b:gong'));                  // Limit 2 -> ältester (b) fliegt raus
  assert.deepEqual(e.activeKeys().sort(), ['a', 'c']);
  assert.equal(e.stop('a'), true);
  assert.equal(e.stop('a'), false);
  e.stopAll();
  assert.deepEqual(e.activeKeys(), []);
});

test('Engine: eigene Datei wird geladen, dekodiert und gecacht; Fehler werden gemeldet', async () => {
  const { ctx, log } = fakeCtx();
  let loads = 0, fail = false;
  const e = S.createEngine({ ctxFactory: () => ctx, setTimer: timers().set, getBytes: async () => { loads++; if (fail) throw new Error('weg'); return new ArrayBuffer(300); } });
  let s = { ...base(), custom: [{ id: 'c:0123456789ab', name: 'Mein', file: 'a.wav' }] };
  s = C.normalizeSounds(s);
  s = C.setSetting(C.setSetting(s, 'c:0123456789ab', 'repeats', 2), 'c:0123456789ab', 'seconds', 1);
  const r = await e.play('p', S.resolveSpec(s, 'c:0123456789ab'));    // Datei 3 s lang, auf 1 s gekürzt, 2×
  assert.equal(r.natural, 3);
  assert.equal(r.duration, 2 * 1 + 0.25);
  assert.equal(log.bufSrc.length, 2);
  await e.play('p', S.resolveSpec(s, 'c:0123456789ab'));
  assert.equal(loads, 1);
  e.forget('c:0123456789ab'); fail = true;
  await assert.rejects(() => e.play('p', S.resolveSpec(s, 'c:0123456789ab')), /weg/);
  assert.deepEqual(e.activeKeys(), []);
});

test('Eigene Dateien: Import, Prüfung, Lesen, Löschen räumt Zuordnungen auf', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snd-'));
  let s = base();
  assert.throws(() => C.addCustom(s, dir, 'virus.exe', Buffer.from('x')), /nicht unterstützt/);
  assert.throws(() => C.addCustom(s, dir, 'leer.mp3', Buffer.alloc(0)), /leer/);
  assert.match(C.checkFile('riesig.wav', 20 * 1024 * 1024), /15 MB/);
  const r = C.addCustom(s, dir, 'Mein Horn.MP3', Buffer.from('abc'));
  s = r.sounds;
  assert.equal(s.custom.length, 1);
  assert.equal(r.entry.name, 'Mein Horn');
  assert.match(r.entry.file, /^[0-9a-f]{12}\.mp3$/);
  assert.equal(C.readCustom(s, dir, r.entry.id).toString(), 'abc');
  assert.equal(C.readCustom(s, dir, '../../etc/passwd'), null);
  s = C.patchGeneral(C.setPlayer(C.setSetting(s, r.entry.id, 'repeats', 3), 'p1', r.entry.id), { defaultSound: r.entry.id });
  assert.equal(s.defaultSound, r.entry.id);
  s = C.renameCustom(s, r.entry.id, 'Horn 2');
  assert.equal(s.custom[0].name, 'Horn 2');
  s = C.removeCustom(s, dir, r.entry.id);
  assert.deepEqual(s.custom, []);
  assert.deepEqual(s.players, {});
  assert.deepEqual(s.settings, {});
  assert.equal(s.defaultSound, null);
  assert.equal(fs.readdirSync(dir).length, 0);
});

test('Eigene Dateien: höchstens 40', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snd-'));
  let s = base();
  for (let i = 0; i < C.MAX_CUSTOM; i++) s = C.addCustom(s, dir, `s${i}.wav`, Buffer.from('x')).sounds;
  assert.throws(() => C.addCustom(s, dir, 'zuviel.wav', Buffer.from('x')), /Maximal/);
});

test('Config: Sounds werden gespeichert, geladen und nicht über config:patch überschrieben', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cfg-')), 'config.json');
  const a = new ConfigStore(f);
  a.data.sounds = C.setPlayer(a.data.sounds, 'p1', 'b:alarm');
  a.save();
  a.patch({ sounds: { enabled: false, players: { evil: 'b:alarm' } }, corner: 'bl' });
  assert.equal(a.data.corner, 'bl');
  assert.equal(a.data.sounds.enabled, true);
  const b = new ConfigStore(f);
  assert.deepEqual(b.data.sounds.players, { p1: 'b:alarm' });
  fs.writeFileSync(f, JSON.stringify({ corner: 'tl' }));       // alte Config ohne Sounds
  const c = new ConfigStore(f);
  assert.equal(c.data.sounds.volume, 0.8);
});

test('OBS-Server liefert eigene Sounds, sounds.js und das Overlay', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'obs-'));
  fs.writeFileSync(path.join(dir, 'o.html'), '<html>overlay</html>');
  fs.writeFileSync(path.join(dir, 's.js'), 'var x=1');
  const port = 33000 + Math.floor(Math.random() * 1000);
  const obs = createObsServer({
    WebSocketServer: class { constructor() { this.clients = new Set(); } on() {} close() {} },
    overlayFile: path.join(dir, 'o.html'), scriptFile: path.join(dir, 's.js'), getSync: () => [], port,
    getSound: id => (id === 'c:0123456789ab' ? { buf: Buffer.from('RIFF'), mime: 'audio/wav' } : null),
  });
  obs.start();
  const get = p => new Promise((res, rej) => http.get({ host: '127.0.0.1', port, path: p }, r => { let b = ''; r.on('data', d => b += d); r.on('end', () => res({ s: r.statusCode, t: r.headers['content-type'], b })); }).on('error', rej));
  try {
    await new Promise(r => setTimeout(r, 100));
    assert.deepEqual(await get('/sound/c%3A0123456789ab'), { s: 200, t: 'audio/wav', b: 'RIFF' });
    assert.equal((await get('/sound/nope')).s, 404);
    assert.equal((await get('/sound/%E0%A4%A')).s, 404);
    assert.match((await get('/sounds.js')).t, /javascript/);
    assert.equal((await get('/')).b, '<html>overlay</html>');
  } finally { obs.stop(); }
});

test('Alle eingebauten Sounds sind gültig', () => {
  const ids = new Set();
  for (const b of S.BUILTIN) {
    assert.ok(/^b:\w+$/.test(b.id) && !ids.has(b.id)); ids.add(b.id);
    assert.ok(b.notes.length && b.notes.every(n => n.d > 0 && n.g > 0 && n.t >= 0 && (n.noise || n.type)));
    const d = S.naturalDuration(b);
    assert.ok(d >= 0.05 && d <= 3, b.id + ' ' + d);
  }
  assert.ok(S.BUILTIN.length >= 14);
});
