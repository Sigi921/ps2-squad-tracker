'use strict';
const test = require('node:test');
const assert = require('node:assert');
const X = require('../renderer/crosshair');

test('clean: Standardwerte, Grenzen, ungültige Eingaben', () => {
  const d = X.clean();
  assert.deepStrictEqual(d, X.DEFAULTS);
  const c = X.clean({ shape: 'nope', color: 'rot', size: 9999, thickness: 0, gap: -3, opacity: 5, dx: 1e6, dy: 'x', enabled: 1, outline: 0 });
  assert.strictEqual(c.shape, X.DEFAULTS.shape);
  assert.strictEqual(c.color, X.DEFAULTS.color);
  assert.deepStrictEqual([c.size, c.thickness, c.gap, c.opacity, c.dx, c.dy], [120, 1, 0, 1, 200, 0]);
  assert.strictEqual(c.enabled, true); assert.strictEqual(c.outline, false);
  assert.strictEqual(X.clean({ color: '#FFAA00' }).color, '#ffaa00');
  assert.strictEqual(X.clean({ opacity: 0.456 }).opacity, 0.46);
});

test('es gibt mindestens 10 Formen, jede mit Namen und Geometrie', () => {
  assert.ok(X.SHAPES.length >= 10);
  assert.strictEqual(new Set(X.SHAPES.map(s => s.id)).size, X.SHAPES.length);
  for (const s of X.SHAPES) {
    assert.ok(s.name);
    assert.ok(X.ops(X.clean({ shape: s.id })).length > 0, s.id);
  }
});

function extent(list) {
  let ex = 0, minX = Infinity, maxX = -Infinity;
  const take = (x, y) => { ex = Math.max(ex, Math.abs(x), Math.abs(y)); minX = Math.min(minX, x); maxX = Math.max(maxX, x); };
  for (const o of list) {
    if (o.k === 'line') { take(o.x1, o.y1); take(o.x2, o.y2); }
    else if (o.k === 'poly') o.pts.forEach(([x, y]) => take(x, y));
    else { take(o.r, o.r); take(-o.r, -o.r); }
  }
  return { ex, minX, maxX };
}

test('alle Formen sind links/rechts symmetrisch um die Mitte und passen ins Fenster', () => {
  for (const s of X.SHAPES) for (const size of [4, 24, 120]) for (const gap of [0, 4, 40]) for (const thickness of [1, 8]) {
    const c = X.clean({ shape: s.id, size, gap, thickness });
    const e = extent(X.ops(c));
    assert.ok(Math.abs(e.minX + e.maxX) < 1e-9, `${s.id} nicht zentriert (${e.minX}, ${e.maxX})`);
    assert.ok(e.ex + thickness + 2 < X.BOX / 2, `${s.id} size ${size} größer als das Fenster`);
  }
});

test('Lücke: Kreuz beginnt erst hinter der Lücke', () => {
  const ops = X.ops(X.clean({ shape: 'cross', size: 40, gap: 6 }));
  for (const o of ops) assert.ok(Math.min(Math.abs(o.x1) + Math.abs(o.y1), Math.abs(o.x2) + Math.abs(o.y2)) >= 6 - 1e-9);
});

test('draw: ruft nur gültige Canvas-Befehle auf (Attrappe) und verschiebt ungerade Strichstärken um ½ px', () => {
  const calls = [];
  const ctx = new Proxy({}, { get: (_t, k) => (k === 'save' || k === 'restore' || typeof k === 'string') ? (...a) => calls.push([k, ...a]) : undefined, set: (_t, k, v) => { calls.push(['set', k, v]); return true; } });
  X.draw(ctx, { shape: 'cross', thickness: 3, outline: true }, 128, 128);
  assert.deepStrictEqual(calls.find(c => c[0] === 'translate'), ['translate', 128.5, 128.5]);
  calls.length = 0;
  X.draw(ctx, { shape: 'cross', thickness: 2, outline: false }, 128, 128);
  assert.deepStrictEqual(calls.find(c => c[0] === 'translate'), ['translate', 128, 128]);
  assert.ok(calls.some(c => c[0] === 'set' && c[1] === 'strokeStyle' && c[2] === '#00ff66'));
  assert.ok(!calls.some(c => c[0] === 'set' && c[2] === '#000000'), 'ohne Rand keine schwarze Schicht');
});
