'use strict';
// Tot/Lebendig-Zustandsmaschine für getrackte Spieler.
// Eingabe: Census-EventStream-Payloads. Ausgabe: 'death' / 'alive' Events.

const { EventEmitter } = require('events');
const { classOf } = require('./census');

const REVIVE_XP = new Set(['7', '53']); // 7 = Revive, 53 = Squad-Revive

class Tracker extends EventEmitter {
  constructor({ now = Date.now, fallbackSeconds = 20, graceMs = 2500 } = {}) {
    super();
    this.now = now;
    this.fallbackMs = fallbackSeconds * 1000;
    this.graceMs = graceMs;
    this.tracked = new Map();                // id -> { name, faction }
    this.classes = {};                       // className -> bool
    this.dead = new Map();                   // id -> { name, className, deathTs, since, shown, isHeadshot }
  }

  setFallbackSeconds(s) { this.fallbackMs = Math.max(5, Number(s) || 20) * 1000; }

  setClasses(map) { this.classes = { ...map }; }

  setTracked(obj) {
    this.tracked = new Map(Object.entries(obj || {}));
    for (const id of [...this.dead.keys()]) {
      if (!this.tracked.has(id)) this._alive(id, 'untracked');
    }
  }

  ids() { return [...this.tracked.keys()]; }

  deadList() {
    return [...this.dead.entries()].map(([id, d]) => ({ characterId: id, ...d }));
  }

  _ts(ev) {
    const t = Number(ev && ev.timestamp);
    return t > 0 ? t * 1000 : this.now();
  }

  _alive(id, reason) {
    const d = this.dead.get(id);
    if (!d) return;
    this.dead.delete(id);
    this.emit('alive', { characterId: id, name: d.name, reason, shown: d.shown });
  }

  _proofOfLife(id, ts, reason) {
    const d = this.dead.get(id);
    if (!d) return;
    if (ts > d.deathTs + this.graceMs) this._alive(id, reason);
  }

  handle(ev) {
    if (!ev || !ev.event_name) return;
    switch (ev.event_name) {
      case 'Death': return this._onDeath(ev);
      case 'GainExperience': return this._onXp(ev);
      case 'PlayerLogin': return this._alive(ev.character_id, 'login');
      case 'PlayerLogout': return this._alive(ev.character_id, 'logout');
      default: return;
    }
  }

  _onDeath(ev) {
    const ts = this._ts(ev);
    // Täter lebt (z. B. getrackter Spieler tötet jemanden) -> Lebenszeichen
    if (ev.attacker_character_id && ev.attacker_character_id !== ev.character_id) {
      this._proofOfLife(ev.attacker_character_id, ts, 'activity');
    }
    const info = this.tracked.get(ev.character_id);
    if (!info) return;

    const className = classOf(ev.character_loadout_id);
    const shown = this.classes[className] !== false && (className !== 'unknown' || this.classes.unknown === true);
    const rec = {
      name: info.name,
      className,
      deathTs: ts,
      since: this.now(),
      isHeadshot: ev.is_headshot === '1' || ev.is_headshot === 1 || ev.is_headshot === true,
      shown,
    };
    const had = this.dead.has(ev.character_id);
    this.dead.set(ev.character_id, rec);
    if (had) this.emit('alive', { characterId: ev.character_id, name: info.name, reason: 'redeath', shown: true });
    if (shown) {
      this.emit('death', {
        characterId: ev.character_id,
        name: info.name,
        className,
        isHeadshot: rec.isHeadshot,
        timestamp: ts,
      });
    }
  }

  _onXp(ev) {
    const ts = this._ts(ev);
    // Wiederbelebung: Event kommt beim Medic, other_id = Wiederbelebter
    if (REVIVE_XP.has(String(ev.experience_id)) && ev.other_id && this.dead.has(ev.other_id)) {
      this._alive(ev.other_id, 'revive');
    }
    // Jede andere Aktion des Spielers selbst = lebt wieder (Respawn)
    if (ev.character_id) this._proofOfLife(ev.character_id, ts, 'activity');
  }

  // Sekündlich aufrufen: Fallback-Timeout
  tick() {
    const t = this.now();
    for (const [id, d] of [...this.dead.entries()]) {
      if (t - d.since >= this.fallbackMs) this._alive(id, 'timeout');
    }
  }

  clear() {
    for (const id of [...this.dead.keys()]) this._alive(id, 'reset');
  }
}

module.exports = { Tracker, REVIVE_XP };
