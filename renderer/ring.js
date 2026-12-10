// Pfeilring um das Fadenkreuz: für jeden verfolgten Squad-Spieler ein Pfeil auf einem Kreis um die Bildschirmmitte (360°),
// oben = vor dir, rechts = rechts von dir, unten = hinter dir. Dazu Nummer und optional Name/Entfernung.
// Einstellungen, Anordnung (layout) und Zeichnen liegen hier, damit Fenster, Einstellungsseite und Tests dasselbe benutzen.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Ring = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEFAULTS = {
    enabled: false,
    radius: 130,          // Abstand der Pfeile vom Fadenkreuz (px)
    size: 30,             // Pfeilgröße (px)
    who: 'all',           // 'all' = alle Squad-Mitglieder, 'pick' = nur die angekreuzten Nummern
    nums: [],             // Nummern 1–12 bei who = 'pick'
    label: 'num',         // 'arrow' nur Pfeil · 'num' Pfeil + Nummer · 'name' Pfeil + Nummer + Name
    dist: true,           // Entfernung dazuschreiben
    stale: true,          // zuletzt gesehene Position (ausgegraut) weiter zeigen
    colorMode: 'player',  // 'player' = je Spieler eine Farbe, 'one' = eine Farbe für alle
    color: '#4ed6e8',
    opacity: 0.95,
    follow: true,         // dem Versatz des Crosshairs folgen
    dx: 0, dy: 0,         // zusätzlicher Versatz (px)
  };
  const LIMITS = { radius: [50, 300], size: [14, 64], opacity: [0.2, 1], dx: [-300, 300], dy: [-300, 300] };
  const BOX = 760;        // Kantenlänge des Overlay-Fensters
  const PALETTE = ['#ff5a5a', '#ffb020', '#f2e45c', '#7ee05a', '#3ecf8e', '#4ed6e8', '#5aa2ff', '#9a7bff', '#e07bff', '#ff7bb8', '#d0d6dd', '#ff8f5a'];

  function clean(c) {
    c = c || {};
    const o = { ...DEFAULTS };
    o.enabled = !!c.enabled;
    for (const k of Object.keys(LIMITS)) {
      const v = Number(c[k] === undefined ? DEFAULTS[k] : c[k]);
      const [lo, hi] = LIMITS[k];
      const x = Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : DEFAULTS[k]));
      o[k] = k === 'opacity' ? +x.toFixed(2) : Math.round(x);
    }
    o.who = c.who === 'pick' ? 'pick' : 'all';
    o.nums = [...new Set((Array.isArray(c.nums) ? c.nums : []).map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= 12))].sort((a, b) => a - b);
    o.label = ['arrow', 'num', 'name'].includes(c.label) ? c.label : DEFAULTS.label;
    o.dist = c.dist === undefined ? DEFAULTS.dist : !!c.dist;
    o.stale = c.stale === undefined ? DEFAULTS.stale : !!c.stale;
    o.colorMode = c.colorMode === 'one' ? 'one' : 'player';
    o.color = /^#[0-9a-f]{6}$/i.test(String(c.color || '')) ? String(c.color).toLowerCase() : DEFAULTS.color;
    o.follow = c.follow === undefined ? DEFAULTS.follow : !!c.follow;
    return o;
  }

  const colorOf = (cfg, num) => (cfg.colorMode === 'one' ? cfg.color : PALETTE[(num - 1 + 12) % 12]);

  // rows: Zeilen von Radar.rows() ({ num, name, state, angle, dist, rel, near }). Ergebnis: Pfeile auf dem Kreis (Mitte = 0/0, y wächst nach unten)
  // und „bei dir“-Spieler (near) separat; Spieler ohne bekannte Richtung (state none, Blick unbekannt) fehlen.
  function layout(rows, cfg, opt) {
    const c = clean(cfg), o = opt || {};
    const arrows = [], near = [];
    for (const r of rows || []) {
      if (c.who === 'pick' && !c.nums.includes(r.num)) continue;
      if (r.state === 'none' || r.angle === undefined) continue;
      if (r.state === 'last' && !c.stale) continue;
      if (r.rel === false) continue;                 // ohne Blickrichtung keine Pfeile um das Fadenkreuz
      const item = { num: r.num, name: r.name, state: r.state, dist: r.dist, angle: r.angle, color: colorOf(c, r.num), dim: r.state === 'last' };
      if (r.near) { near.push(item); continue; }
      const a = r.angle * Math.PI / 180;
      item.x = Math.sin(a) * c.radius; item.y = -Math.cos(a) * c.radius;
      arrows.push(item);
    }
    return { arrows, near, headingKnown: o.headingKnown !== false };
  }

  function draw(ctx, view, cfg, cx, cy) {
    const c = clean(cfg), L = layout(view && view.rows, c, { headingKnown: view ? view.headingKnown : false });
    const s = c.size;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    const text = (t, x, y, px, color) => {
      ctx.font = `700 ${px}px "Segoe UI", Arial, sans-serif`;
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.85)'; ctx.strokeText(t, x, y);
      ctx.fillStyle = color; ctx.fillText(t, x, y);
    };
    for (const it of L.arrows) {
      ctx.globalAlpha = c.opacity * (it.dim ? 0.45 : 1);
      ctx.save();
      ctx.translate(it.x, it.y);
      ctx.rotate(it.angle * Math.PI / 180);
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.55); ctx.lineTo(s * 0.42, s * 0.45); ctx.lineTo(0, s * 0.22); ctx.lineTo(-s * 0.42, s * 0.45); ctx.closePath();
      ctx.fillStyle = it.color; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(0,0,0,.9)'; ctx.stroke();
      ctx.restore();
      if (c.label !== 'arrow') {
        // Beschriftung auf der Innenseite (zum Fadenkreuz hin), damit sie nie aus dem Fenster ragt
        const ux = -Math.sin(it.angle * Math.PI / 180), uy = Math.cos(it.angle * Math.PI / 180);
        const lines = [String(it.num)];
        if (c.label === 'name') lines.push(String(it.name || ''));
        if (c.dist && it.dist) lines.push(it.dist);
        const gap = s * 0.75, lh = Math.max(11, Math.round(s * 0.4));
        const bx = it.x + ux * (gap + (lines.length - 1) * lh * 0.5), by = it.y + uy * (gap + (lines.length - 1) * lh * 0.5);
        lines.forEach((t, i) => text(t, bx, by + (i - (lines.length - 1) / 2) * lh, i === 0 ? Math.round(lh * 1.25) : Math.round(lh * 0.9), it.color));
      }
    }
    // Spieler direkt neben dir: Kreise unten in der Reihe (Pfeil hätte keine Richtung)
    L.near.forEach((it, i) => {
      const x = (i - (L.near.length - 1) / 2) * (s * 1.1), y = c.radius * 0.45;
      ctx.globalAlpha = c.opacity;
      ctx.beginPath(); ctx.arc(x, y, s * 0.3, 0, Math.PI * 2); ctx.fillStyle = it.color; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(0,0,0,.9)'; ctx.stroke();
      if (c.label !== 'arrow') text(String(it.num), x, y + s * 0.62, Math.max(11, Math.round(s * 0.42)), it.color);
    });
    if (view && view.headingKnown === false && view.rows && view.rows.length) { ctx.globalAlpha = 0.9; text('Blick ?', 0, -c.radius - s * 0.9, 12, '#ffb020'); }
    ctx.restore();
  }

  return { DEFAULTS, LIMITS, BOX, PALETTE, clean, layout, draw, colorOf };
});
