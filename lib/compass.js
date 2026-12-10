'use strict';
// Blickrichtung (0 = Norden, 90 = Osten, im Uhrzeigersinn) aus der Kompassleiste über der Minimap.
// Die Leiste zeigt ≈91° auf ihrer Breite; Beschriftungen (N, NO, O …) stehen alle 45° und ihre Mitte liegt auf ihrer Richtung.
// Damit ergibt jede erkannte Beschriftung die Blickrichtung auf etwa ein Grad genau – wenn man weiß, welche es ist.
// Erkannt wird zuverlässig nur: Block groß/klein (N,O,S,W vs. NO,SO,SW,NW), das breite W und das N (an zwei Außenstrichen). Alles andere folgt aus der Stetigkeit:
// die Drehung wird laufend gemessen (Verschiebung der Leiste); die nächstliegende passende Beschriftung korrigiert dann Drift.
// Wer die Richtung von Hand setzt („ich schaue gerade nach Osten“), gibt nur den Startwert vor.

const STRIP_DEG = 91.4;
const CARD = [0, 90, 180, 270];
const INTER = [45, 135, 225, 315];
const NAMES = ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'];

const norm = d => ((d % 360) + 360) % 360;
const diff = (a, b) => { const d = Math.abs(norm(a) - norm(b)); return d > 180 ? 360 - d : d; };
function mean(list) {                      // Kreismittel
  let sx = 0, sy = 0;
  for (const a of list) { sx += Math.cos(a * Math.PI / 180); sy += Math.sin(a * Math.PI / 180); }
  return norm(Math.atan2(sy, sx) * 180 / Math.PI);
}
const name8 = deg => NAMES[Math.round(norm(deg) / 45) % 8];

class Compass {
  constructor({ now = Date.now } = {}) {
    this.now = now;
    this.reset();
  }
  reset() { this.heading = null; this.lastTurn = null; this.fixAt = 0; this.how = null; this.pend = null; this.ok = false; }

  // Startwert von Hand (Blickrichtung ungefähr, ±20°); danach rasten die Beschriftungen ein
  anchor(deg) { if (Number.isFinite(Number(deg))) { this.heading = norm(Number(deg)); this.how = 'hand'; this.pend = null; this.fixAt = this.now(); } return this.get(); }

  // turn: Gesamtdrehung (Grad) seit Start aus der Verschiebung der Leiste; ok: Messung gültig; labels/W: Ergebnis von Minimap.stripLabels
  update({ turn, ok, labels, W }) {
    if (Number.isFinite(turn)) {
      if (this.heading !== null && this.lastTurn !== null && ok) this.heading = norm(this.heading + (turn - this.lastTurn));
      this.lastTurn = turn;
    }
    this.ok = !!ok;
    if (!labels || !labels.length || !W) return this.get();
    const ppd = W / STRIP_DEG, cx = W / 2;
    const fromLabel = (l, bearing) => norm(bearing - (l.x - cx) / ppd);
    const usable = labels.filter(l => !l.clipped && l.x >= 0.12 * W && l.x <= 0.88 * W);
    // 1) sicher erkannte Buchstaben (breites W, N): absolute Richtung
    const ABS = { W: 270, N: 0 };
    const ws = usable.filter(l => (l.glyph && ABS[l.glyph] !== undefined) || l.wide).map(l => ({ h: fromLabel(l, ABS[l.glyph] !== undefined ? ABS[l.glyph] : 270), g: l.glyph || 'W' }));
    if (ws.length) {
      const h = mean(ws.map(w => w.h)), g = ws[0].g;
      if (this.heading === null || diff(h, this.heading) <= 25) { this.setFix(h, this.heading === null ? g : this.how); this.pend = null; return this.get(); }
      // widerspricht der laufenden Schätzung: erst nach 5 gleichen Bildern in Folge umstellen
      if (this.pend && diff(this.pend.h, h) <= 6) this.pend.n++; else this.pend = { h, n: 1 };
      if (this.pend.n >= 5) { this.setFix(h, g); this.pend = null; }
      return this.get();
    }
    // 2) sonst nächstliegende passende Beschriftung zur laufenden Schätzung
    if (this.heading !== null) {
      const hs = [];
      for (const l of usable) {
        const cands = (l.type === 'card' ? CARD : INTER).map(b => fromLabel(l, b));
        let best = null;
        for (const c of cands) if (!best || diff(c, this.heading) < diff(best, this.heading)) best = c;
        if (best !== null && diff(best, this.heading) <= (l.type === 'card' ? 30 : 20)) hs.push(best);
      }
      if (hs.length) this.setFix(mean(hs), this.how);
    }
    return this.get();
  }

  setFix(h, how) { this.heading = norm(h); this.how = how; this.fixAt = this.now(); }

  get() {
    return { deg: this.heading, known: this.heading !== null, name: this.heading === null ? null : name8(this.heading), how: this.how, ageMs: this.fixAt ? this.now() - this.fixAt : null };
  }
}

module.exports = { Compass, norm, diff, name8, NAMES };
