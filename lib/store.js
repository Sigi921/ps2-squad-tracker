'use strict';
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  serviceId: 's:example',          // öffentliche ID (10 Abfragen/Min); eigene kostenlose ID unter Erweitert eintragbar
  characterName: '',
  extraOutfits: [],              // Outfit-Tags, z. B. "DIGT"
  manualPlayers: [],             // [{id,name,faction}]
  tracked: {},                   // id -> {name,faction}
  classes: { medic: true, heavy: true, engineer: true, infiltrator: true, lightassault: true, max: true },
  displayId: null,
  corner: 'tr',                  // tr, tl, br, bl
  fallbackSeconds: 20,           // länger als ~20 s kann niemand mehr wiederbelebt werden
  onlyOnline: true,
  obsEnabled: false,
  rosterCache: null,
  sessionWin: null,              // Position/Größe des Statistik-Fensters {x,y,width,height}
  vision: null,                  // Squad-Radar per Bilderkennung der Minimap (siehe main.js VISION_DEFAULTS)
  updates: { auto: true },       // Update-Funktion: beim Start und alle paar Stunden nach neuer Version suchen
  sessionPin: false,             // Statistik-Fenster immer im Vordergrund
  fallbackMigrated: false,
  sounds: {
    enabled: true,
    volume: 0.8,               // Master-Lautstärke 0..1
    defaultSound: null,        // Sound für alle Spieler ohne eigenen (null = keiner)
    stopOnAlive: true,         // Sound abbrechen, sobald der Spieler wieder lebt
    maxParallel: 4,            // so viele Sounds gleichzeitig
    obs: false,                // auch in der OBS-Browserquelle abspielen
    players: {},               // characterId -> Sound-ID | 'none'
    settings: {},              // Sound-ID -> {volume, seconds, repeats, gapMs}
    custom: [],                // [{id:'c:…', name, file}]
  },
};

const { normalizeSounds } = require('./soundcfg');

class ConfigStore {
  constructor(file) {
    this.file = file;
    this.data = JSON.parse(JSON.stringify(DEFAULTS));
    this.data.sounds = normalizeSounds(null);
    this.load();
  }

  load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.data = {
        ...this.data, ...raw,
        classes: { ...DEFAULTS.classes, ...(raw.classes || {}) },
        sounds: normalizeSounds(raw.sounds),
      };
      // einmalig: alter Standardwert 60 s -> neuer Standard 20 s (selbst gewählte Werte bleiben)
      if (!raw.fallbackMigrated) { if (raw.fallbackSeconds === 60) this.data.fallbackSeconds = 20; this.data.fallbackMigrated = true; }
    } catch (_) { /* erste Nutzung */ }
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2));
    } catch (e) {
      console.error('Config speichern fehlgeschlagen:', e.message);
    }
  }

  patch(p) {
    for (const [k, v] of Object.entries(p || {})) {
      if (k in DEFAULTS && k !== 'sounds') this.data[k] = v;   // Sounds nur über die eigenen Kanäle (geprüft)
    }
    this.save();
    return this.data;
  }
}

module.exports = { ConfigStore, DEFAULTS };
