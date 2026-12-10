const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { ensureLangData } = require('../lib/ocr');

test('Sprachdaten werden entpackt in den Cache gelegt (kein Netzwerk/URL nötig, Windows-Pfad mit Leerzeichen ok)', () => {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'ps2 src '));
  const dst = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ps2 dst ')), 'ocr');
  const payload = Buffer.alloc(1_200_000, 7);
  fs.writeFileSync(path.join(src, 'eng.traineddata.gz'), zlib.gzipSync(payload));
  assert.strictEqual(ensureLangData(src, dst), dst);
  assert.ok(fs.readFileSync(path.join(dst, 'eng.traineddata')).equals(payload));
  // zweiter Aufruf nutzt den Cache (Quelle darf fehlen)
  fs.rmSync(src, { recursive: true });
  assert.strictEqual(ensureLangData(src, dst), dst);
});

test('Fehlende Sprachdaten ergeben eine verständliche Fehlermeldung', () => {
  assert.throws(() => ensureLangData(path.join(os.tmpdir(), 'gibt-es-nicht'), path.join(os.tmpdir(), 'ps2-x-' + Date.now())), /npm install/);
});
