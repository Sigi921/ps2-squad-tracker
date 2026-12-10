'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { PNG } = require('pngjs');   // nur zum Gegenprüfen im Test
const { encodePng, crc32 } = require('../lib/pngenc');

test('CRC32 stimmt (Standardwert für "123456789")', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
});

test('PNG wird von einem unabhängigen Leser exakt zurückgelesen', () => {
  const w = 37, h = 11, px = Buffer.alloc(w * h * 4);
  for (let i = 0; i < px.length; i++) px[i] = (i * 7 + (i >> 3)) & 255;
  const back = PNG.sync.read(encodePng(w, h, px));
  assert.equal(back.width, w); assert.equal(back.height, h);
  assert.deepEqual(Buffer.from(back.data), px);
});

test('PNG: falsche Größe wird abgelehnt, Uint8Array mit Versatz geht', () => {
  assert.throws(() => encodePng(2, 2, Buffer.alloc(3)));
  const big = new Uint8Array(100), sub = big.subarray(4, 4 + 16);
  sub.fill(200);
  const back = PNG.sync.read(encodePng(2, 2, sub));
  assert.equal(back.data[0], 200);
});
