'use strict';
// Speichert die laufende Session, den Verlauf (letzte 30 Sessions) und die Waffennamen in einer JSON-Datei.
const fs = require('fs');
const path = require('path');
const { MAX_HISTORY } = require('./session');

class SessionStore {
  constructor(file, fsImpl = fs) {
    this.file = file; this.fs = fsImpl;
    this.current = null;     // Snapshot der laufenden Session
    this.history = [];       // Snapshots beendeter Sessions, neueste zuerst
    this.names = {};         // weaponId -> Name
    this.xpNames = {};       // experience_id -> Beschreibung
    this.opp = {};           // characterId -> {name, tag, faction, kills, deaths, at, fail}
    this.load();
  }

  load() {
    try {
      const j = JSON.parse(this.fs.readFileSync(this.file, 'utf8'));
      const ok = h => h && (h.v === 1 || h.v === 2);
      this.current = ok(j.current) ? j.current : null;
      this.history = Array.isArray(j.history) ? j.history.filter(ok).slice(0, MAX_HISTORY) : [];
      const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
      this.names = obj(j.names); this.xpNames = obj(j.xpNames); this.opp = obj(j.opp);
    } catch (_) { /* erste Nutzung oder kaputte Datei */ }
  }

  save() {
    try {
      this.fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      this.fs.writeFileSync(tmp, JSON.stringify({ current: this.current, history: this.history, names: this.names, xpNames: this.xpNames, opp: this.opp }));
      this.fs.renameSync(tmp, this.file);
    } catch (e) { console.error('Session speichern fehlgeschlagen:', e.message); }
  }

  archive(snap, endedAt) {
    this.history.unshift({ ...snap, endedAt });
    this.history = this.history.slice(0, MAX_HISTORY);
  }

  // Gegner-Cache begrenzen (die zuletzt gesehenen bleiben)
  trimOpp(max = 3000) {
    const ids = Object.keys(this.opp);
    if (ids.length <= max) return;
    ids.sort((a, b) => (this.opp[b].at || 0) - (this.opp[a].at || 0));
    for (const id of ids.slice(max)) delete this.opp[id];
  }

  remove(startedAt) {
    this.history = this.history.filter(h => h.startedAt !== startedAt);
  }
}

module.exports = { SessionStore };
