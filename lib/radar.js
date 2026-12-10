'use strict';
// Squad-Radar aus der Minimap: verbindet die Blasen (Nummer + Lage auf der Karte) mit der Squad-Liste (Nummer → Name)
// und liefert Zeilen für das Panel über der Minimap: Richtung (Pfeil), Entfernung, Wort.
// Die Bildverarbeitung selbst steckt in renderer/minimap.js, die OCR der Liste läuft im Hauptprozess (main.js).

const Minimap = require('../renderer/minimap');
const Plates = require('../renderer/plates');

const FOLLOW_MS = 4000;      // so lange darf eine Blase ohne lesbare Ziffer ihrem letzten Platz zugeordnet werden
const FOLLOW_PX = 18;        // … wenn sie höchstens so weit (Kartenpixel) davon entfernt ist
const LIST_KEEP_MS = 45000;  // Eintrag der Squad-Liste bleibt so lange, auch wenn die OCR ihn nicht liest
const FRESH_MS = 1500;       // jünger = „live“

class Radar {
  constructor({ getNames, getSelf, now = Date.now } = {}) {
    this.getNames = getNames || (() => []);
    this.getSelf = getSelf || (() => null);
    this.now = now;
    this.cfg = { rotates: false, mapMeters: 300, lostSec: 30, selfNum: 0 };
    this.heading = null;         // Blickrichtung in Grad (0 = Norden) aus dem Kompass; null = unbekannt
    this.turn = 0;               // Summe aller Drehungen in Grad (rechts = plus), aus der Kompassleiste
    this.list = new Map();       // Nummer -> { raws, name, id, known, seen }
    this.tracks = new Map();     // Nummer -> { dx, dy, t, how }
    this.strays = [];            // Blasen ohne Zuordnung im letzten Bild
    this.map = { w: 0, h: 0, at: 0, ms: 0, members: 0, unknown: 0 };
    this.listAt = 0;
  }

  configure(c) {
    const o = { ...this.cfg };
    if (c.rotates !== undefined) o.rotates = !!c.rotates;
    if (c.mapMeters !== undefined) o.mapMeters = Math.min(5000, Math.max(20, Number(c.mapMeters) || 300));
    if (c.lostSec !== undefined) o.lostSec = Math.min(300, Math.max(3, Number(c.lostSec) || 30));
    if (c.selfNum !== undefined) o.selfNum = Math.min(12, Math.max(0, Math.round(Number(c.selfNum) || 0)));
    this.cfg = o;
  }

  clear() { this.list.clear(); this.tracks.clear(); this.strays = []; this.turn = 0; this.heading = null; this.map = { w: 0, h: 0, at: 0, ms: 0, members: 0, unknown: 0 }; this.listAt = 0; }

  // lines: OCR-Zeilen der Squad-Liste (Text oder { text, bbox }); ctx.h = Höhe des OCR-Bildes (für die Zeilenlage), ctx.colors = { Nummer: Farbton }
  setList(lines, ctx) {
    const t = this.now();
    const names = this.getNames();
    const H = ctx && Number(ctx.h) > 0 ? Number(ctx.h) : 0;
    const present = new Set();
    for (const { num, raw, yc, alt } of Minimap.parseSquadList(lines)) {
      present.add(num);
      let e = this.list.get(num);
      if (!e) { e = { raws: [], name: raw, id: null, known: false, seen: t, yf: null, hue: null }; this.list.set(num, e); }
      e.seen = t; e.missed = 0;
      if (H && yc != null) e.yf = Math.min(1, Math.max(0, yc / H));
      if (ctx && ctx.hues && ctx.hues[num] !== undefined) e.hue = ctx.hues[num];
      if (ctx && ctx.leaders) e.leader = ctx.leaders.includes(num);
      e.raws.push(raw); if (e.raws.length > 8) e.raws.shift();
      const m = Plates.matchPlate(raw, names) || (alt ? Plates.matchPlate(alt, names) : null);
      if (m) { e.name = m.name; e.id = m.id; e.known = true; continue; }
      // kein bekannter Name: die am häufigsten gelesene Schreibweise nehmen; wechselt der Spieler, zählt die neue
      const cnt = new Map();
      for (const r of e.raws) cnt.set(r, (cnt.get(r) || 0) + 1);
      let best = raw, n = 0;
      for (const [r, c] of cnt) if (c > n || (c === n && r === raw)) { best = r; n = c; }
      if (e.known && Plates.lev(Plates.fold(e.name), Plates.fold(raw)) > 2) { e.known = false; e.id = null; e.raws = [raw]; best = raw; }
      if (!e.known) e.name = best;
    }
    // Zeilenweise gelesene Liste ist vollständig: wer drei Durchläufe in Folge fehlt, hat das Squad verlassen
    if (ctx && ctx.authoritative && present.size) {
      for (const [num, e] of this.list) if (!present.has(num) && (e.missed = (e.missed || 0) + 1) >= 3) { this.list.delete(num); this.tracks.delete(num); }
    }
    for (const [num, e] of this.list) if (t - e.seen > LIST_KEEP_MS) { this.list.delete(num); this.tracks.delete(num); }
    this.listAt = t;
  }

  setHeading(deg) { this.heading = Number.isFinite(deg) ? ((deg % 360) + 360) % 360 : null; }

  // Farbtöne der Namen in der Liste (Grad); die Blasen auf der Karte haben dieselbe Farbe
  // Der eigene Eintrag (und ein hervorgehobener Gruppenführer) ist in der Liste oft gelb markiert; diese Farbe gehört nicht zu den Blasen.
  // Deshalb zählen Töne, die in mindestens zwei Zeilen vorkommen; bei weniger als drei farbigen Zeilen alle außer der eigenen Nummer.
  hues() {
    const cnt = new Map();
    let n = 0;
    for (const [num, e] of this.list) {
      if (e.hue === null || e.hue === undefined || num === this.cfg.selfNum) continue;
      const k = Math.round(e.hue / 10) * 10 % 360;
      cnt.set(k, (cnt.get(k) || 0) + 1); n++;
    }
    const keep = [...cnt].filter(([, c]) => n < 3 || c >= 2).map(([h]) => h);
    return keep.sort((a, b) => a - b);
  }

  // Gesamtdrehung seit Start in Grad (rechts = plus)
  setTurn(total) { if (Number.isFinite(total)) this.turn = total; }

  // m: { w, h, members: [{num,x,y}], unknown: [{x,y}], ms }  – Koordinaten in Pixeln des Kartenausschnitts
  setMap(m) {
    const t = this.now();
    const w = Number(m.w) || 0, h = Number(m.h) || 0;
    if (!w || !h) return;
    const cx = w / 2, cy = h / 2;
    const touched = new Set();
    for (const p of m.members || []) {
      this.tracks.set(p.num, { dx: p.x - cx, dy: p.y - cy, t, how: 'ziffer', h: this.turn });
      touched.add(p.num);
    }
    // Blasen ohne lesbare Ziffer: dem Spieler zuordnen, der zuletzt in der Nähe war
    const strays = [];
    for (const u of m.unknown || []) {
      const dx = u.x - cx, dy = u.y - cy;
      let best = null, bd = FOLLOW_PX;
      for (const [num, tr] of this.tracks) {
        if (touched.has(num) || t - tr.t > FOLLOW_MS) continue;
        const d = Math.hypot(tr.dx - dx, tr.dy - dy);
        if (d <= bd) { bd = d; best = num; }
      }
      if (best !== null) { this.tracks.set(best, { dx, dy, t, how: 'folge', h: this.turn }); touched.add(best); }
      else strays.push({ dx, dy, t, h: this.turn });
    }
    // Gruppenführer: auf der Karte ein goldener Stern statt einer Blase mit Ziffer
    const leaders = [...this.list].filter(([n, e]) => e.leader && !this.isSelf(n, e)).map(([n]) => n);
    if (m.stars && m.stars.length && leaders.length === 1 && !touched.has(leaders[0])) {
      const num = leaders[0], prev = this.tracks.get(num);
      let pick = null;
      if (prev && t - prev.t <= FOLLOW_MS * 2) {
        let bd = 40;
        for (const st of m.stars) { const d = Math.hypot(st.x - cx - prev.dx, st.y - cy - prev.dy); if (d < bd) { bd = d; pick = st; } }
      }
      if (!pick) pick = m.stars[0];
      this.tracks.set(num, { dx: pick.x - cx, dy: pick.y - cy, t, how: 'stern', h: this.turn });
      touched.add(num);
    }
    this.strays = strays;
    this.map = { w, h, at: t, ms: m.ms || 0, members: (m.members || []).length, unknown: (m.unknown || []).length };
  }

  isSelf(num, e) {
    if (this.cfg.selfNum) return num === this.cfg.selfNum;
    const me = this.getSelf();
    if (!me || !me.name || !e) return false;
    return !!Plates.matchPlate(e.name, [{ id: 'self', name: me.name }]);
  }

  fmtDist(dpx) {
    const m = dpx * this.cfg.mapMeters / (this.map.w || 260);
    if (m < 8) return 'bei dir';
    const r = m >= 100 ? Math.round(m / 10) * 10 : Math.round(m / 5) * 5;
    return r + ' m';
  }

  // Richtung zur letzten Position, relativ zu deinem Blick (oben im Pfeil = vorwärts).
  // Karte fest nach Norden (Standard): Himmelsrichtung der Blase minus Blickrichtung aus dem Kompass; ohne Kompass bleibt es die Himmelsrichtung.
  // Karte dreht sich mit: Der Winkel wandert gegen deine Drehung seit der Sichtung mit.
  place(tr) {
    const p = Minimap.polar(tr.dx, tr.dy);
    const rotates = this.cfg.rotates;
    const dist = p.dist;
    let angle = p.angle, rel = true;
    if (rotates) angle = (((angle - (this.turn - (tr.h || 0))) % 360) + 360) % 360;
    else if (this.heading !== null) angle = (((angle - this.heading) % 360) + 360) % 360;
    else rel = false;
    return { angle, dist, rel, text: this.fmtDist(dist), word: rel ? Minimap.relWord(angle) : Minimap.cardinal(angle), near: this.fmtDist(dist) === 'bei dir' };
  }

  rows() {
    const t = this.now();
    const lostMs = this.cfg.lostSec * 1000;
    const nums = new Set([...this.list.keys()]);
    for (const [num, tr] of this.tracks) if (t - tr.t <= lostMs) nums.add(num);
    const rows = [];
    for (const num of [...nums].sort((a, b) => a - b)) {
      const e = this.list.get(num) || null;
      if (this.isSelf(num, e)) continue;
      const tr = this.tracks.get(num);
      const age = tr ? t - tr.t : Infinity;
      const row = { num, name: e ? e.name : 'Nr. ' + num, known: !!(e && e.known), state: 'none', y: e && e.yf !== null && e.yf !== undefined ? +e.yf.toFixed(4) : null };
      if (tr && age <= lostMs) {
        const p = this.place(tr);
        row.state = age <= FRESH_MS ? (tr.how === 'folge' ? 'folge' : 'live') : 'last';
        row.angle = Math.round(p.angle); row.dist = p.text; row.word = p.word; row.near = p.near; row.rel = p.rel; row.age = Math.round(age / 1000);
      }
      rows.push(row);
    }
    const strays = this.strays.filter(s => t - s.t <= FRESH_MS).slice(0, 3).map(s => { const p = this.place(s); return { angle: Math.round(p.angle), dist: p.text, word: p.word }; });
    return { rows, strays, rotates: this.cfg.rotates, heading: this.heading, headingKnown: this.cfg.rotates || this.heading !== null };
  }

  // Eichung: der Squad-Spieler `num` (sonst der nächste gerade gesehene) ist wirklich `meters` entfernt -> Kartenbreite in Metern
  calibrate(meters, num) {
    const t = this.now();
    const m = Number(meters);
    if (!(m > 0)) return { ok: false, error: 'Bitte eine Entfernung in Metern angeben.' };
    let best = null;
    for (const [n, tr] of this.tracks) {
      if (num && n !== Number(num)) continue;
      if (t - tr.t > FRESH_MS || tr.how !== 'ziffer') continue;
      const d = Math.hypot(tr.dx, tr.dy);
      if (!best || d < best.d) best = { num: n, d };
    }
    if (!best) return { ok: false, error: 'Kein Squad-Spieler mit lesbarer Nummer auf der Karte gerade sichtbar.' };
    if (best.d < 8) return { ok: false, error: 'Der Spieler steht zu nah an der Kartenmitte. Geh etwas weiter weg und eiche noch einmal.' };
    const w = this.map.w || 260;
    const mm = Math.min(5000, Math.max(20, Math.round(m * w / best.d)));
    this.cfg.mapMeters = mm;
    return { ok: true, mapMeters: mm, num: best.num, px: Math.round(best.d) };
  }

  info() {
    const t = this.now();
    return {
      mapMeters: this.cfg.mapMeters, turn: Math.round(this.turn), heading: this.heading === null ? null : Math.round(this.heading), hues: this.hues(),
      list: this.list.size, listAgeSec: this.listAt ? Math.round((t - this.listAt) / 1000) : null,
      mapAgeSec: this.map.at ? Math.round((t - this.map.at) / 1000) : null,
      members: this.map.members, unknown: this.map.unknown, mapMs: this.map.ms,
    };
  }
}

module.exports = { Radar, FOLLOW_MS, FRESH_MS };
