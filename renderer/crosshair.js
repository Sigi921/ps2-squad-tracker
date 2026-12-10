// Crosshair (Zielfadenkreuz): Formen, Einstellungen und Zeichnen. Wird vom Overlay-Fenster, von der Einstellungsseite
// (Vorschau) und von den Tests benutzt. Alle Formen sind um den Mittelpunkt (0,0) gebaut; y wächst nach unten.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Crosshair = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SHAPES = [
    { id: 'dot', name: 'Punkt' },
    { id: 'ring', name: 'Ring' },
    { id: 'ringdot', name: 'Ring + Punkt' },
    { id: 'cross', name: 'Kreuz' },
    { id: 'crossdot', name: 'Kreuz + Punkt' },
    { id: 'ringcross', name: 'Ring + Kreuz' },
    { id: 't', name: 'T-Kreuz' },
    { id: 'x', name: 'Diagonalkreuz' },
    { id: 'chevron', name: 'Winkel' },
    { id: 'brackets', name: 'Ecken' },
    { id: 'diamond', name: 'Raute' },
    { id: 'triangle', name: 'Dreieck' },
  ];

  const DEFAULTS = {
    enabled: false, shape: 'crossdot', color: '#00ff66', size: 24, thickness: 2, gap: 4, opacity: 1, outline: true, dx: 0, dy: 0,
  };
  const LIMITS = { size: [4, 120], thickness: [1, 8], gap: [0, 40], opacity: [0.1, 1], dx: [-200, 200], dy: [-200, 200] };
  const BOX = 256;   // Kantenlänge des Overlay-Fensters bzw. der Zeichenfläche

  function clean(c) {
    c = c || {};
    const o = { ...DEFAULTS };
    o.enabled = c.enabled === undefined ? DEFAULTS.enabled : !!c.enabled;
    o.shape = SHAPES.some(s => s.id === c.shape) ? c.shape : DEFAULTS.shape;
    o.color = /^#[0-9a-f]{6}$/i.test(String(c.color || '')) ? String(c.color).toLowerCase() : DEFAULTS.color;
    for (const k of Object.keys(LIMITS)) {
      const v = Number(c[k] === undefined ? DEFAULTS[k] : c[k]);
      const [lo, hi] = LIMITS[k];
      o[k] = Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : DEFAULTS[k]));
      if (k !== 'opacity') o[k] = Math.round(o[k]); else o[k] = +o[k].toFixed(2);
    }
    o.outline = c.outline === undefined ? DEFAULTS.outline : !!c.outline;
    return o;
  }

  // Geometrie einer Form als Liste einfacher Elemente (Linien, Kreise, Polygone)
  function ops(c) {
    const r = c.size / 2, g = Math.min(c.gap, Math.max(0, r - 1)), t = c.thickness;
    const L = (x1, y1, x2, y2) => ({ k: 'line', x1, y1, x2, y2 });
    const ring = rad => ({ k: 'ring', r: rad });
    const dot = rad => ({ k: 'dot', r: rad });
    const poly = pts => ({ k: 'poly', pts });
    const plus = (gap, len) => [L(-len, 0, -gap, 0), L(gap, 0, len, 0), L(0, -len, 0, -gap), L(0, gap, 0, len)];
    const dotR = Math.max(1, t * 0.75);
    switch (c.shape) {
      case 'dot': return [dot(Math.max(1.5, r / 3))];
      case 'ring': return [ring(r)];
      case 'ringdot': return [ring(r), dot(dotR)];
      case 'cross': return plus(g, r);
      case 'crossdot': return [...plus(Math.max(g, dotR + 1), r), dot(dotR)];
      case 'ringcross': return [ring(r * 0.7), ...plus(Math.max(g, 0), r * 1.25)];
      case 't': return [L(-r, 0, -g, 0), L(g, 0, r, 0), L(0, g, 0, r)];
      case 'x': { const d = r * 0.707, e = g * 0.707; return [L(-d, -d, -e, -e), L(e, e, d, d), L(d, -d, e, -e), L(-e, e, -d, d)]; }
      case 'chevron': { const a = r * 0.9; return [L(-a, a * 0.6, 0, -a * 0.1), L(a, a * 0.6, 0, -a * 0.1)]; }
      case 'brackets': { const a = r, b = Math.max(2, r * 0.45); return [
        L(-a, -a, -a + b, -a), L(-a, -a, -a, -a + b), L(a, -a, a - b, -a), L(a, -a, a, -a + b),
        L(-a, a, -a + b, a), L(-a, a, -a, a - b), L(a, a, a - b, a), L(a, a, a, a - b)]; }
      case 'diamond': return [poly([[0, -r], [r, 0], [0, r], [-r, 0]])];
      case 'triangle': return [poly([[0, r * 0.7], [-r * 0.8, -r * 0.6], [r * 0.8, -r * 0.6]])];
      default: return [dot(2)];
    }
  }

  // Zeichnet in einen 2D-Kontext (Punkt (cx,cy) = Mitte). Bei ungerader Strichstärke wird um ein halbes Pixel verschoben,
  // damit die Linien auf ganzen Pixeln liegen und nicht verwaschen.
  function draw(ctx, c, cx, cy) {
    c = clean(c);
    const list = ops(c), t = c.thickness, off = t % 2 && list.some(o => o.k === 'line') ? 0.5 : 0;
    ctx.save();
    ctx.translate(cx + off, cy + off);
    ctx.lineCap = 'butt'; ctx.lineJoin = 'miter';
    ctx.globalAlpha = c.opacity;
    const pass = (color, extra) => {
      ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = t + extra;
      for (const o of list) {
        ctx.beginPath();
        if (o.k === 'line') {
          // Linienenden mit verlängern, damit der Rand rundum gleich dick ist
          const dx = o.x2 - o.x1, dy = o.y2 - o.y1, n = Math.hypot(dx, dy) || 1, e = extra / 2;
          ctx.moveTo(o.x1 - dx / n * e, o.y1 - dy / n * e); ctx.lineTo(o.x2 + dx / n * e, o.y2 + dy / n * e); ctx.stroke();
        } else if (o.k === 'ring') { ctx.arc(0, 0, o.r, 0, Math.PI * 2); ctx.stroke(); }
        else if (o.k === 'dot') { ctx.arc(0, 0, o.r + extra / 2, 0, Math.PI * 2); ctx.fill(); }
        else if (o.k === 'poly') { o.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.stroke(); }
      }
    };
    if (c.outline) pass('#000000', 2);
    pass(c.color, 0);
    ctx.restore();
  }

  return { SHAPES, DEFAULTS, LIMITS, BOX, clean, ops, draw };
});
