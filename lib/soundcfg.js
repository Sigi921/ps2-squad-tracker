'use strict';
// Sound-Konfiguration: prüfen/säubern, Zuordnungen ändern, eigene Dateien verwalten. Reine Logik (fs wird übergeben) -> testbar.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const S = require('../renderer/sounds');

const EXTS = ['.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac', '.opus'];
const MAX_BYTES = 15 * 1024 * 1024;
const MAX_CUSTOM = 40;

const isBuiltin = id => !!S.builtinById(id);
const bool = (v, d) => (typeof v === 'boolean' ? v : d);
const num = (v, d, lo, hi) => { const n = Number(v); return isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

function cleanName(n) {
  return String(n || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 40) || 'Sound';
}

function normalizeSounds(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const custom = [];
  for (const c of Array.isArray(r.custom) ? r.custom : []) {
    if (!c || !/^c:[0-9a-f]{12}$/.test(c.id) || typeof c.file !== 'string' || /[\\/]/.test(c.file)) continue;
    if (!EXTS.includes(path.extname(c.file).toLowerCase())) continue;
    if (custom.some(x => x.id === c.id)) continue;
    custom.push({ id: c.id, name: cleanName(c.name), file: c.file });
  }
  const known = id => isBuiltin(id) || custom.some(c => c.id === id);
  const players = {};
  if (r.players && typeof r.players === 'object') {
    for (const [pid, sid] of Object.entries(r.players)) {
      if (sid === 'none' || known(sid)) players[String(pid)] = sid;
    }
  }
  const settings = {};
  if (r.settings && typeof r.settings === 'object') {
    for (const [sid, st] of Object.entries(r.settings)) {
      if (!known(sid) || !st || typeof st !== 'object') continue;
      const o = {};
      for (const k of Object.keys(S.DEFAULTS)) if (st[k] !== undefined) o[k] = S.clampSetting(k, st[k]);
      if (Object.keys(o).length) settings[sid] = o;
    }
  }
  return {
    enabled: bool(r.enabled, true),
    volume: num(r.volume, 0.8, 0, 1),
    defaultSound: known(r.defaultSound) ? r.defaultSound : null,
    stopOnAlive: bool(r.stopOnAlive, true),
    maxParallel: Math.round(num(r.maxParallel, 4, 1, 16)),
    obs: bool(r.obs, false),
    players, settings, custom,
  };
}

// ---- Änderungen (geben immer ein neues, bereinigtes Objekt zurück)
function patchGeneral(sounds, patch) {
  const p = patch || {};
  const next = { ...sounds };
  for (const k of ['enabled', 'stopOnAlive', 'obs']) if (typeof p[k] === 'boolean') next[k] = p[k];
  if (p.volume !== undefined) next.volume = num(p.volume, sounds.volume, 0, 1);
  if (p.maxParallel !== undefined) next.maxParallel = Math.round(num(p.maxParallel, sounds.maxParallel, 1, 16));
  if (p.defaultSound !== undefined) next.defaultSound = p.defaultSound;
  return normalizeSounds(next);
}

function setPlayer(sounds, characterId, soundId) {
  const players = { ...sounds.players };
  if (!soundId) delete players[characterId]; else players[characterId] = soundId;
  return normalizeSounds({ ...sounds, players });
}

function setSetting(sounds, soundId, key, value) {
  if (!(key in S.DEFAULTS)) return sounds;
  const settings = { ...sounds.settings, [soundId]: { ...(sounds.settings[soundId] || {}), [key]: value } };
  return normalizeSounds({ ...sounds, settings });
}

function resetSetting(sounds, soundId) {
  const settings = { ...sounds.settings };
  delete settings[soundId];
  return normalizeSounds({ ...sounds, settings });
}

// ---- Eigene Dateien
function checkFile(name, size) {
  const ext = path.extname(String(name || '')).toLowerCase();
  if (!EXTS.includes(ext)) return `Dateityp ${ext || '(keiner)'} nicht unterstützt (erlaubt: ${EXTS.join(' ')})`;
  if (!(size > 0)) return 'Datei ist leer';
  if (size > MAX_BYTES) return 'Datei ist größer als 15 MB';
  return null;
}

// bytes: Buffer. Gibt {sounds, entry} zurück oder wirft Error mit deutscher Meldung.
function addCustom(sounds, dir, displayName, bytes, fsImpl = fs) {
  const err = checkFile(displayName, bytes.length);
  if (err) throw new Error(err);
  if (sounds.custom.length >= MAX_CUSTOM) throw new Error(`Maximal ${MAX_CUSTOM} eigene Sounds`);
  const ext = path.extname(displayName).toLowerCase();
  const hex = crypto.randomBytes(6).toString('hex');
  const entry = { id: 'c:' + hex, name: cleanName(path.basename(displayName, path.extname(displayName))), file: hex + ext };
  fsImpl.mkdirSync(dir, { recursive: true });
  fsImpl.writeFileSync(path.join(dir, entry.file), bytes);
  return { sounds: normalizeSounds({ ...sounds, custom: [...sounds.custom, entry] }), entry };
}

function removeCustom(sounds, dir, id, fsImpl = fs) {
  const e = sounds.custom.find(c => c.id === id);
  if (!e) return sounds;
  try { fsImpl.unlinkSync(path.join(dir, e.file)); } catch (_) { /* war schon weg */ }
  const players = {};
  for (const [p, s] of Object.entries(sounds.players)) if (s !== id) players[p] = s;
  const settings = { ...sounds.settings }; delete settings[id];
  return normalizeSounds({
    ...sounds, custom: sounds.custom.filter(c => c.id !== id), players, settings,
    defaultSound: sounds.defaultSound === id ? null : sounds.defaultSound,
  });
}

function renameCustom(sounds, id, name) {
  return normalizeSounds({ ...sounds, custom: sounds.custom.map(c => (c.id === id ? { ...c, name: cleanName(name) } : c)) });
}

function readCustom(sounds, dir, id, fsImpl = fs) {
  const e = sounds.custom.find(c => c.id === id);
  if (!e) return null;
  try { return fsImpl.readFileSync(path.join(dir, e.file)); } catch (_) { return null; }
}

const MIME = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.flac': 'audio/flac', '.aac': 'audio/aac', '.opus': 'audio/ogg' };
const mimeOf = file => MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';

module.exports = {
  EXTS, MAX_BYTES, MAX_CUSTOM, normalizeSounds, patchGeneral, setPlayer, setSetting, resetSetting,
  checkFile, addCustom, removeCustom, renameCustom, readCustom, mimeOf,
};
