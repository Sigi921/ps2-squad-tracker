'use strict';
const { app, BrowserWindow, ipcMain, screen, Menu, dialog, desktopCapturer, globalShortcut, shell, session: electronSession } = require('electron');
const fs = require('fs');
const IS_LINUX = process.platform === 'linux';
// Linux: durchsichtige Fenster (Panel, Crosshair) brauchen einen Compositing-Fenstermanager (GNOME, KDE, XFCE mit Compositing …)
if (IS_LINUX && app.commandLine) app.commandLine.appendSwitch('enable-transparent-visuals');
const path = require('path');
const WebSocket = require('ws');

const { ConfigStore } = require('./lib/store');
const { createClient, CLASSES, normalizeServiceId, effectiveServiceId, PUBLIC_SERVICE_ID } = require('./lib/census');
const { buildRoster } = require('./lib/roster');
const { Tracker } = require('./lib/tracker');
const { Stream } = require('./lib/stream');
const { createObsServer } = require('./lib/obs');
const { createOcr } = require('./lib/ocr');
const importer = require('./lib/importer');
const { manualSearch, createBudget } = require('./lib/resolve');
const Sounds = require('./renderer/sounds');
const soundCfg = require('./lib/soundcfg');
const { Session } = require('./lib/session');
const { SessionStore } = require('./lib/sessionstore');
const { Radar } = require('./lib/radar');
const Crosshair = require('./renderer/crosshair');
const Ring = require('./renderer/ring');
const { Compass } = require('./lib/compass');
const { listHues, withNumbers } = require('./lib/listcolor');
const { readListRows } = require('./lib/listrows');
const Minimap = require('./renderer/minimap');
const { createUpdater } = require('./lib/updater');

const REFRESH_MS = 5 * 60 * 1000;
const OVERLAY_W = 440;
const OVERLAY_H = 720;

let mainWin = null;
let sessionWin = null;
let overlayWin = null;
let cfg;
let client;
let tracker;
let stream;
let obs;
let ocr = null;
let updater = null;
let refreshTimer = null;
let refreshing = false;
let roster = null;
let session = null;
let sessionStore = null;
let sessionDirty = false;
const toastState = new Map(); // characterId -> death-Nachricht (für Overlay-/OBS-Sync)
const logLines = [];
const status = { api: { ok: null, error: null, at: null }, stream: false, nextRefreshAt: null, refreshing: false, events: 0 };

// ---------------------------------------------------------------- Hilfsfunktionen
function log(msg) {
  const line = new Date().toLocaleTimeString('de-DE') + '  ' + msg;
  logLines.push(line);
  if (logLines.length > 200) logLines.shift();
  push('log', line);
}

function push(channel, data) {
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send(channel, data);
  if (channel === 'session' && sessionWin && !sessionWin.isDestroyed()) sessionWin.webContents.send(channel, data);
}

function pushStatus() { push('status', { ...status }); }

const importBudget = createBudget();   // höchstens 6 Präfixsuchen pro Minute über alle Bereiche eines Screenshots
let lastWaitLog = 0;
function makeClient() {
  client = createClient({
    serviceId: cfg.data.serviceId,
    onWait: sec => {
      push('import:progress', { phase: 'wait', seconds: sec });
      if (Date.now() - lastWaitLog > 30000) { lastWaitLog = Date.now(); log(`Census-Limit der öffentlichen ID erreicht – warte ${sec} s (eigene ID unter „Erweitert“ eintragen hebt das auf)`); }
    },
  });
}

const soundDir = () => path.join(app.getPath('userData'), 'sounds');

// Der Sound hängt nur an der frischen Nachricht (Overlay/OBS); beim erneuten Senden des Stands (toastState) wird er nie wiederholt.
function sendToast(msg) {
  let live = msg;
  if (msg.type === 'death') {
    toastState.set(msg.characterId, msg);
    const sound = Sounds.soundForPlayer(cfg.data.sounds, msg.characterId);
    if (sound) live = { ...msg, sound };
  } else if (msg.type === 'alive') toastState.delete(msg.characterId);
  if (overlayWin && !overlayWin.isDestroyed()) overlayWin.webContents.send('event', live);
  if (obs) obs.broadcast(cfg.data.sounds.obs ? live : msg);
  push('dead', tracker.deadList());
}

// ---------------------------------------------------------------- Overlay
function pickDisplay() {
  const all = screen.getAllDisplays();
  const want = Number(cfg.data.displayId);
  return all.find(d => Number(d.id) === want) || screen.getPrimaryDisplay();
}

function positionOverlay() {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  const wa = pickDisplay().workArea;
  const c = cfg.data.corner || 'tr';
  const x = c.endsWith('l') ? wa.x + 10 : wa.x + wa.width - OVERLAY_W - 10;
  const y = c.startsWith('t') ? wa.y + 10 : wa.y + wa.height - OVERLAY_H - 10;
  overlayWin.setBounds({ x: Math.round(x), y: Math.round(y), width: OVERLAY_W, height: OVERLAY_H });
  overlayWin.webContents.send('event', { type: 'corner', corner: c });
}

function createOverlay() {
  overlayWin = new BrowserWindow({
    width: OVERLAY_W,
    height: OVERLAY_H,
    transparent: true,
    frame: false,
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      autoplayPolicy: 'no-user-gesture-required',   // Sounds im Overlay ohne Klick
    },
  });
  overlayWin.setIgnoreMouseEvents(true);
  overlayWin.setAlwaysOnTop(true, 'screen-saver');
  overlayWin.setVisibleOnAllWorkspaces(true);
  overlayWin.loadFile(path.join(__dirname, 'renderer', 'overlay.html'));
  overlayWin.webContents.on('did-finish-load', () => {
    positionOverlay();
    overlayWin.showInactive();
    for (const m of toastState.values()) overlayWin.webContents.send('event', m);
  });
  // Windows verschiebt Fenster beim Anzeigen gern auf den Hauptmonitor -> nachkorrigieren
  setTimeout(positionOverlay, 1000);
  setTimeout(positionOverlay, 3000);
  overlayWin.on('closed', () => { overlayWin = null; });
}

// ---------------------------------------------------------------- Roster
function nextRefresh() {
  status.nextRefreshAt = Date.now() + REFRESH_MS;
  pushStatus();
}

// Jede Änderung an Outfits/Spielern zählt die Revision hoch. Läuft gerade ein Abruf mit alter Konfiguration,
// wird dessen Ergebnis verworfen und sofort neu geladen (sonst tauchen gerade Entfernte wieder auf).
let cfgRev = 0;
let lookupCache = {};   // Charakter→Outfit, Tag→Outfit (nur Speicher, 1 h) – spart Abfragen
let rerun = false;
let refreshDone = Promise.resolve();

function refreshRoster(reason = 'auto') {
  if (refreshing) { rerun = true; return refreshDone; }   // läuft schon: danach noch einmal, Aufrufer wartet mit
  refreshing = true;
  refreshDone = (async () => {
    try {
      let why = reason;
      do { rerun = false; await refreshOnce(why); why = 'Änderung'; } while (rerun);
    } finally {
      refreshing = false;
      status.refreshing = false;
      nextRefresh();
    }
  })();
  return refreshDone;
}

async function refreshOnce(reason) {
  if (!cfg.data.characterName && !cfg.data.extraOutfits.length && !cfg.data.manualPlayers.length) {
    roster = { members: [], outfits: [], errors: [], notes: [], self: null, at: Date.now() };   // nichts mehr konfiguriert -> Liste leeren
    cfg.data.rosterCache = roster;
    cfg.save();
    if (session) syncStats();
    push('roster', roster);
    return;
  }
  const rev = cfgRev;
  status.refreshing = true;
  pushStatus();
  log(`Roster wird geladen (${reason}) …`);
  try {
    if (/manuell|Einstellung/.test(reason)) lookupCache = {};   // „Jetzt aktualisieren“ lädt alles frisch
    const r = await buildRoster(client, cfg.data, lookupCache);
    if (rev !== cfgRev) { rerun = true; return; }   // Konfiguration hat sich währenddessen geändert -> Ergebnis veraltet
    const failedAll = !r.members.length && r.errors.length;
    status.api = { ok: !failedAll, error: failedAll ? r.errors.join(' | ') : null, at: Date.now() };
    for (const n of r.notes) log('Hinweis: ' + n);
    for (const e of r.errors) log('Fehler: ' + e);
    if (!failedAll) {
      roster = r;
      // Namen/Fraktion der getrackten Spieler aktuell halten
      let changed = false;
      for (const m of r.members) {
        const t = cfg.data.tracked[m.id];
        if (t && (t.name !== m.name || t.faction !== m.faction)) {
          cfg.data.tracked[m.id] = { name: m.name, faction: m.faction };
          changed = true;
        }
      }
      cfg.data.rosterCache = r;
      cfg.save();
      if (changed) applyTracked();
      log(`Roster: ${r.members.length} Spieler, ${r.members.filter(m => m.online).length} online`);
      if (session) { syncStats(); if (session.syncOnline(onlineOf)) sessionDirty = true; }
    }
    push('roster', roster || { members: [], outfits: [], errors: r.errors, notes: r.notes });
  } catch (e) {
    status.api = { ok: false, error: e.message, at: Date.now() };
    log('Roster-Fehler: ' + e.message);
  }
}

// Outfit bzw. Einzelspieler SOFORT aus der angezeigten Liste nehmen (ohne Netzabruf).
// Wer danach in keiner Quelle mehr steht, wird auch nicht mehr getrackt.
function pruneRoster({ tag = null, playerId = null }) {
  if (!roster) return;
  const t = tag ? tag.toLowerCase() : null;
  const own = roster.outfits.find(o => o.label === 'Eigenes Outfit');
  const ownTag = own && own.alias ? own.alias.toLowerCase() : null;
  const dropTag = t && t !== ownTag ? '[' + t + ']' : null;   // das eigene Outfit bleibt, auch wenn es zusätzlich als Zusatz-Outfit stand
  const members = [];
  const gone = [];
  for (const m of roster.members) {
    const sources = m.sources.filter(src => {
      if (dropTag && src.toLowerCase() === dropTag) return false;
      if (playerId && m.id === playerId && src === 'Einzeln') return false;
      return true;
    });
    if (sources.length) members.push({ ...m, sources }); else gone.push(m.id);
  }
  const outfits = roster.outfits.filter(o => !(t && o.label === 'Zusatz-Outfit' && o.alias && o.alias.toLowerCase() === t));
  roster = { ...roster, members, outfits };
  for (const id of gone) delete cfg.data.tracked[id];
  cfg.data.rosterCache = roster;
}

// Dein eigener Charakter wird für die Einzelstatistik immer mitgezählt (ohne Toast, außer du wählst ihn selbst aus).
// (merkt sich den letzten bekannten Stand: ein Roster-Hänger darf dich nicht aus der Statistik werfen)
let lastSelf = null;
function selfInfo() {
  if (roster && roster.self && roster.self.id) lastSelf = { id: String(roster.self.id), name: roster.self.name, faction: roster.self.faction };
  return lastSelf;
}

// Wer zählt in der Team-Statistik? Alle aus der Liste, die online sind (auch ohne Klick), dazu angeklickte und du selbst.
// Wer einmal in der Session dabei war, bleibt es bis zum Reset (seine Zeit und Zahlen bleiben stehen, wenn er offline geht).
// Toasts und Sounds gibt es weiterhin nur für angeklickte Spieler (tracker.ids()).
const STATS_MAX = 300;     // Spieler mit vollen Events (Tod, XP, Login)
const LOGIN_MAX = 600;     // weitere Listen-Mitglieder nur für Login/Logout
const statsSeen = new Map();   // id -> {name, faction}; bleibt bis zum Reset, auch wenn die Liste den Spieler kurz nicht enthält

const rosterMembers = () => (roster && roster.members) || [];

function statsTracked() {
  const t = { ...cfg.data.tracked };
  const s = selfInfo();
  if (s && !t[s.id]) t[s.id] = { name: s.name, faction: s.faction };
  const members = new Map(rosterMembers().map(m => [m.id, m]));
  for (const m of members.values()) if (m.online) statsSeen.set(m.id, { name: m.name, faction: m.faction });
  for (const [id, info] of statsSeen) {
    if (t[id]) continue;
    const m = members.get(id);
    if (m) statsSeen.set(id, { name: m.name, faction: m.faction });
    if (Object.keys(t).length < STATS_MAX) t[id] = m ? { name: m.name, faction: m.faction } : info;
  }
  return t;
}

let lastStreamKey = '';
function syncStats() {
  const s = selfInfo();
  session.setSelf(s && s.id);
  const t = statsTracked();
  session.setTracked(t, onlineOf);
  sessionDirty = true;
  const ids = Object.keys(t);
  const loginIds = rosterMembers().map(m => m.id).filter(id => !t[id]).slice(0, LOGIN_MAX);
  const key = ids.slice().sort().join(',') + '|' + loginIds.slice().sort().join(',');
  if (key !== lastStreamKey) { lastStreamKey = key; stream.setCharacters(ids, loginIds); }
}

function applyTracked() {
  tracker.setTracked(cfg.data.tracked);
  syncStats();
  push('tracked', cfg.data.tracked);
}

// ---------------------------------------------------------------- Session-Statistik
const SESSION_RESUME_MS = 2 * 60 * 60 * 1000;   // nach einem Neustart innerhalb von 2 h läuft die Session weiter
const OPP_RETRY_MS = 10 * 60 * 1000;

const onlineOf = id => {
  const m = roster && (roster.members || []).find(x => x.id === id);
  return m ? !!m.online : undefined;
};

function snapOpts(extra) {
  return { names: sessionStore.names, xpNames: sessionStore.xpNames, opp: sessionStore.opp, ...extra };
}

// Diagnose: Wie vollständig ist, was Census liefert? (Lücken im Stream = fehlende Zahlen, verpasste Events kommen nicht nach)
let diag = null;
function resetDiag() {
  diag = { since: Date.now(), drops: 0, downMs: 0, downAt: status.stream ? null : Date.now(), events: 0, xpEvents: 0, lastXpAt: null, lastEventAt: null };
}
function sessionView() {
  const d = { ...diag, up: !!status.stream, downMs: diag.downMs + (diag.downAt ? Date.now() - diag.downAt : 0), counted: Object.keys(statsTracked()).length };
  return { current: session.snapshot(snapOpts()), now: Date.now(), pin: !!cfg.data.sessionPin, diag: d };
}

function persistSession() {
  sessionStore.current = session.snapshot(snapOpts());
  sessionStore.save();
}

function startSession(initial) {
  session = initial || new Session();
  statsSeen.clear();
  if (initial) for (const p of initial.players.values()) statsSeen.set(p.id, { name: p.name, faction: p.faction });   // wiederhergestellte Session: alle bleiben dabei
  resetDiag();
  if (stream) syncStats();
  else { session.setSelf(selfInfo() && selfInfo().id); session.setTracked(statsTracked(), onlineOf); }
  sessionDirty = true;
}

// Reset: alles auf null, alle, die gerade online sind, starten neu ab jetzt
function resetSession() {
  startSession();
  persistSession();
}

// Nachschlagen im Hintergrund, pro Durchlauf nur EINE Gruppe (schont das Limit der öffentlichen ID):
//   1. Gegner (Name/Tag + lebenslange K/D)  2. Waffennamen  3. XP-Arten
let lastLookup = 0;
let lookupBusy = false;
const lookupFail = { weapons: 0, xp: 0 };
async function sessionLookups() {
  if (lookupBusy || !client || !session) return;
  const publicId = effectiveServiceId(cfg.data.serviceId) === PUBLIC_SERVICE_ID;
  if (Date.now() - lastLookup < (publicId ? 20000 : 4000)) return;
  lookupBusy = true;
  try {
    const now = Date.now();
    // 1) Gegner
    const opp = sessionStore.opp;
    const todo = session.opponentIds().filter(id => !opp[id] || (!opp[id].name && now - (opp[id].fail || 0) > OPP_RETRY_MS)).slice(0, 40);
    if (todo.length) {
      lastLookup = now;
      let info = {}, stats = {};
      try { info = await client.getCharactersInfo(todo); } catch (e) { log('Gegner nicht ladbar: ' + e.message); }
      try { stats = await client.getLifetimeStats(todo); } catch (e) { log('Gegner-K/D nicht ladbar: ' + e.message); }
      for (const id of todo) {
        const c = info[id], st = stats[id] || {};
        opp[id] = c
          ? { name: c.name, tag: c.tag, faction: c.faction, kills: st.kills, deaths: st.deaths, at: Date.now() }
          : { fail: Date.now(), at: Date.now() };
      }
      sessionStore.trimOpp(); sessionStore.save(); sessionDirty = true;
      return;
    }
    // 2) Waffen
    const wm = session.weaponIds().filter(id => !sessionStore.names[id]);
    if (wm.length && now - lookupFail.weapons > 5 * 60 * 1000) {
      lastLookup = now;
      try {
        const names = await client.getItemNames(wm);
        Object.assign(sessionStore.names, names);
        for (const id of wm) if (!names[id]) sessionStore.names[id] = 'Waffe ' + id;   // unbekannt: nicht ständig neu fragen
        sessionStore.save(); sessionDirty = true;
      } catch (e) { lookupFail.weapons = Date.now(); log('Waffennamen nicht ladbar: ' + e.message); }
      return;
    }
    // 3) XP-Arten
    const xm = session.xpIds().filter(id => !sessionStore.xpNames[id]);
    if (xm.length && now - lookupFail.xp > 5 * 60 * 1000) {
      lastLookup = now;
      try {
        const names = await client.getExperienceNames(xm);
        Object.assign(sessionStore.xpNames, names);
        for (const id of xm) if (!names[id]) sessionStore.xpNames[id] = 'XP ' + id;
        sessionStore.save(); sessionDirty = true;
      } catch (e) { lookupFail.xp = Date.now(); log('XP-Namen nicht ladbar: ' + e.message); }
    }
  } finally { lookupBusy = false; }
}

// ---------------------------------------------------------------- IPC
function publicState() {
  return {
    config: cfg.data,
    roster,
    status: { ...status },
    dead: tracker.deadList(),
    displays: screen.getAllDisplays().map((d, i) => ({
      id: d.id, label: `Monitor ${i + 1}${d.id === screen.getPrimaryDisplay().id ? ' (primär)' : ''} – ${d.bounds.width}×${d.bounds.height}`,
    })),
    log: logLines.slice(-80),
  };
}

function setupUpdater() {
  let pkg = {};
  try { pkg = require('./package.json'); } catch (_) { /* ohne package.json keine Update-Quelle */ }
  // nur für Tests aus dem Quellcode: andere Repo-Angabe und eigener Server statt GitHub
  const dev = !app.isPackaged ? process.env : {};
  if (dev.PS2_UPDATE_REPO && /^[\w.-]+\/[\w.-]+$/.test(dev.PS2_UPDATE_REPO)) { const [owner, repo] = dev.PS2_UPDATE_REPO.split('/'); pkg = { build: { publish: [{ provider: 'github', owner, repo }] } }; }
  updater = createUpdater({
    currentVersion: app.getVersion(), pkg, isPackaged: app.isPackaged, platform: process.platform, env: process.env,
    getAutoUpdater: () => require('electron-updater').autoUpdater,
    fetchJson: async url => {
      if (dev.PS2_UPDATE_API) url = url.replace('https://api.github.com', dev.PS2_UPDATE_API);
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15000);
      try {
        const r = await fetch(url, { headers: { 'User-Agent': 'PS2-Squad-Tracker', Accept: 'application/vnd.github+json' }, signal: ctl.signal });
        if (!r.ok) throw new Error('GitHub antwortet mit ' + r.status);
        return await r.json();
      } finally { clearTimeout(t); }
    },
    openExternal: url => shell.openExternal(url),
    emit: st => push('update', st),
    getSettings: () => ({ auto: !(cfg.data.updates && cfg.data.updates.auto === false) }),
    setSettings: p => { cfg.data.updates = { ...(cfg.data.updates || {}), ...p }; cfg.save(); },
    log,
  });
  updater.start();
}

function setupIpc() {
  // ---- Updates (GitHub-Releases): siehe lib/updater.js
  ipcMain.handle('update:state', () => (updater ? updater.getState() : null));
  ipcMain.handle('update:check', () => (updater ? updater.check({}) : null));
  ipcMain.handle('update:download', () => (updater ? updater.download() : null));
  ipcMain.handle('update:install', () => (updater ? updater.install() : false));
  ipcMain.handle('update:release', () => (updater ? updater.openRelease() : false));
  ipcMain.handle('update:auto', (_e, on) => (updater ? updater.setAuto(!!on) : null));

  ipcMain.handle('state:get', () => publicState());

  ipcMain.handle('config:patch', async (_e, patch) => {
    const before = { ...cfg.data };
    cfg.patch(patch);
    const d = cfg.data;
    if (d.serviceId !== before.serviceId) {
      d.serviceId = normalizeServiceId(d.serviceId) || PUBLIC_SERVICE_ID;   // leer = öffentliche ID
      cfg.save();
      makeClient();
      stream.setServiceId(d.serviceId);
    }
    tracker.setClasses(d.classes);
    tracker.setFallbackSeconds(d.fallbackSeconds);
    if (d.displayId !== before.displayId || d.corner !== before.corner) { positionOverlay(); applyCrosshair(); applyRing(); }
    if (d.obsEnabled !== before.obsEnabled) { d.obsEnabled ? obs.start() : obs.stop(); }
    if (d.characterName !== before.characterName || d.serviceId !== before.serviceId) { cfgRev++; refreshRoster('Einstellung'); }
    return publicState();
  });

  ipcMain.handle('roster:refresh', async () => { await refreshRoster('manuell'); return publicState(); });

  ipcMain.handle('track:bulk', (_e, { add = [], remove = [] }) => {
    for (const p of add) cfg.data.tracked[p.id] = { name: p.name, faction: p.faction };
    for (const id of remove) delete cfg.data.tracked[id];
    cfg.save();
    applyTracked();
    return cfg.data.tracked;
  });

  ipcMain.handle('track:clear', () => {
    cfg.data.tracked = {};
    cfg.save();
    applyTracked();
    return cfg.data.tracked;
  });

  ipcMain.handle('player:add', async (_e, name) => {
    try {
      const ch = await client.findCharacter(name);
      if (!ch) return { ok: false, error: `„${name}“ nicht gefunden` };
      if (!cfg.data.manualPlayers.some(p => p.id === ch.id)) {
        cfg.data.manualPlayers.push({ id: ch.id, name: ch.name, faction: ch.faction });
      }
      cfg.data.tracked[ch.id] = { name: ch.name, faction: ch.faction };
      cfgRev++;
      cfg.save();
      applyTracked();
      await refreshRoster('Spieler hinzugefügt');
      return { ok: true, name: ch.name };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Entfernen passiert sofort und lokal (kein Netzabruf, kein Warten): Konfiguration + angezeigte Liste + Tracking werden direkt angepasst.
  ipcMain.handle('player:remove', (_e, id) => {
    cfgRev++;
    cfg.data.manualPlayers = cfg.data.manualPlayers.filter(p => p.id !== id);
    delete cfg.data.tracked[id];
    pruneRoster({ playerId: id });
    cfg.save();
    applyTracked();
    push('roster', roster || { members: [], outfits: [], errors: [], notes: [] });
    log('Einzelspieler entfernt');
    refreshRoster('Spieler entfernt');   // gleicht im Hintergrund noch einmal mit Census ab (Online-Status etc.)
    return { ok: true, state: publicState() };
  });

  ipcMain.handle('outfit:add', async (_e, tag) => {
    const t = String(tag || '').trim().replace(/^\[|\]$/g, '');
    if (!t) return { ok: false, error: 'Kein Tag angegeben' };
    try {
      const o = await client.findOutfitByTag(t);
      if (!o) return { ok: false, error: `Outfit [${t}] nicht gefunden` };
      if (!cfg.data.extraOutfits.some(x => x.toLowerCase() === t.toLowerCase())) cfg.data.extraOutfits.push(o.alias || t);
      cfgRev++;
      cfg.save();
      await refreshRoster('Outfit hinzugefügt');
      return { ok: true, name: o.name };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle('outfit:remove', (_e, tag) => {
    cfgRev++;
    const t = String(tag || '');
    cfg.data.extraOutfits = cfg.data.extraOutfits.filter(x => x.toLowerCase() !== t.toLowerCase());
    pruneRoster({ tag: t });
    cfg.save();
    applyTracked();
    push('roster', roster || { members: [], outfits: [], errors: [], notes: [] });
    log(`Outfit [${t}] entfernt`);
    refreshRoster('Outfit entfernt');
    return { ok: true, state: publicState() };
  });

  // ---- Screenshot-Import ----
  ipcMain.handle('import:analyze', async (_e, payload) => {
    try {
      const res = await importer.analyze(payload, {
        ocr: getOcr(),
        roster: roster ? roster.members : [],
        client,
        budget: importBudget,
        onProgress: p => push('import:progress', p),
      });
      log(`Screenshot-Import: ${res.rows.length} Zeilen gelesen, ${(res.stats.batch || 0) + (res.stats.prefix || 0)} Census-Abfragen`);
      return { ok: true, ...res };
    } catch (e) {
      log('Import-Fehler: ' + e.message);
      return { ok: false, error: e.message };
    }
  });

  ipcMain.handle('import:locate', async (_e, payload) => {
    try { return { ok: true, words: await importer.locate(payload, { ocr: getOcr() }) }; }
    catch (e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle('import:search', async (_e, text) => {
    try { return { ok: true, list: await manualSearch(client, text) }; }
    catch (e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle('import:apply', async (_e, { players = [], outfits = [] }) => {
    const inRoster = new Set(((roster && roster.members) || []).map(m => m.id));
    let added = 0;
    for (const p of players) {
      if (!p || !p.id) continue;
      cfg.data.tracked[p.id] = { name: p.name, faction: p.faction };
      if (!inRoster.has(p.id) && !cfg.data.manualPlayers.some(m => m.id === p.id)) {
        cfg.data.manualPlayers.push({ id: p.id, name: p.name, faction: p.faction });
      }
      added++;
    }
    const addedOutfits = [];
    for (const tag of outfits) {
      const t = String(tag || '').trim();
      if (!t || cfg.data.extraOutfits.some(x => x.toLowerCase() === t.toLowerCase())) continue;
      try {
        const o = await client.findOutfitByTag(t);
        if (o) { cfg.data.extraOutfits.push(o.alias || t); addedOutfits.push(o.alias || t); }
      } catch (_) { /* Outfit optional */ }
    }
    cfgRev++;
    cfg.save();
    applyTracked();
    log(`Import: ${added} Spieler übernommen${addedOutfits.length ? ', Outfits: ' + addedOutfits.join(', ') : ''}`);
    await refreshRoster('Import');
    return { ok: true, added, outfits: addedOutfits, state: publicState() };
  });

  ipcMain.handle('toast:test', (_e, cls) => {
    const id = 'test-' + cls;
    sendToast({ type: 'death', characterId: id, name: 'Testspieler', className: cls, isHeadshot: false, timestamp: Date.now() });
    setTimeout(() => sendToast({ type: 'alive', characterId: id }), 6000);
    return true;
  });

  // Test mit einem echten verfolgten Spieler -> Toast + dessen Sound (und Rückkehr nach 6 s)
  ipcMain.handle('toast:test-player', (_e, id) => {
    const p = cfg.data.tracked[id];
    if (!p) return false;
    sendToast({ type: 'death', characterId: id, name: p.name, className: 'medic', isHeadshot: false, timestamp: Date.now() });
    setTimeout(() => sendToast({ type: 'alive', characterId: id }), 6000);
    return true;
  });

  // ---- Session-Statistik
  ipcMain.handle('session:get', () => sessionView());
  ipcMain.handle('session:reset', () => { resetSession(); const v = sessionView(); push('session', v); return v; });
  ipcMain.handle('session:open', () => { openSessionWin(); return true; });
  ipcMain.handle('session:pin', (_e, on) => {
    if (sessionWin && !sessionWin.isDestroyed()) sessionWin.setAlwaysOnTop(!!on);
    cfg.data.sessionPin = !!on; cfg.save();
    return !!on;
  });

  // ---- Squad-Radar (Minimap per Bildschirmaufnahme)
  ipcMain.handle('crosshair:get', () => ({ config: crosshairCfg(), shapes: Crosshair.SHAPES }));
  ipcMain.handle('crosshair:set', (_e, patch) => {
    cfg.data.crosshair = Crosshair.clean({ ...crosshairCfg(), ...(patch || {}) });
    cfg.save();
    applyCrosshair();
    applyRing();
    return { config: crosshairCfg() };
  });
  ipcMain.handle('ring:get', () => ({
    config: ringCfg(), running: !!(radar && visionCfg().enabled),
    list: radar ? [...radar.list].map(([num, e]) => ({ num, name: e.name })).sort((a, b) => a.num - b.num) : [],
  }));
  ipcMain.handle('ring:set', (_e, patch) => {
    cfg.data.ring = Ring.clean({ ...ringCfg(), ...(patch || {}) });
    cfg.save();
    applyRing();
    return { config: ringCfg() };
  });
  ipcMain.handle('vision:get', () => ({ config: visionCfg(), info: visionInfo() }));
  ipcMain.handle('vision:sources', async () => (await listSources(true)).map(({ raw, ...s }) => s));
  ipcMain.handle('vision:set', async (_e, patch) => {
    const prev = visionCfg();
    const next = { ...prev };
    for (const k of ['enabled', 'sourceId', 'sourceName', 'rotates', 'mapMeters', 'lostSec', 'selfNum', 'panelDx', 'panelDy', 'panelCapture']) if (patch && patch[k] !== undefined) next[k] = patch[k];
    for (const k of ['map', 'list']) if (patch && patch[k]) next[k] = cleanRect(patch[k], prev[k]);
    next.mapMeters = Math.min(5000, Math.max(20, Number(next.mapMeters) || 300));
    next.lostSec = Math.min(300, Math.max(3, Number(next.lostSec) || 30));
    next.selfNum = Math.min(12, Math.max(0, Math.round(Number(next.selfNum) || 0)));
    next.panelDx = Math.min(4000, Math.max(-4000, Math.round(Number(next.panelDx) || 0)));
    next.panelDy = Math.min(4000, Math.max(-4000, Math.round(Number(next.panelDy) || 0)));
    next.enabled = !!next.enabled; next.rotates = !!next.rotates; next.panelCapture = !!next.panelCapture;
    const restart = ['enabled', 'sourceId', 'sourceName'].some(k => next[k] !== prev[k]);
    cfg.data.vision = next;
    cfg.save();
    if (restart) await applyVision();
    else {
      if (radar) radar.configure(next);
      if (panelWin && !panelWin.isDestroyed() && panelWin.setContentProtection) panelWin.setContentProtection(!next.panelCapture);
      sendVisionCmd({ cmd: 'cfg', map: next.map, list: next.list, mask: panelMask() });
      positionPanel();
    }
    return { config: visionCfg(), info: visionInfo() };
  });
  // Panel verschieben: { move: bool } Modus ein/aus, { reset: true } Standardplatz
  ipcMain.handle('vision:panelmove', (_e, p) => {
    p = p || {};
    if (p.reset) { savePanelPos(0, 0); positionPanel(); }
    if (p.toggle) setPanelMove(!panelMove);
    else if (p.move !== undefined) setPanelMove(p.move);
    return { config: visionCfg(), info: visionInfo() };
  });
  // Maus auf dem Schloss: Panel muss dort klickbar sein, auch wenn es gesperrt (durchklickbar) ist
  ipcMain.handle('radar:hover', (_e, p) => { panelHover = !!(p && p.over); applyPanelMouse(); return true; });
  // Ziehen im Panel (Verschiebe-Modus): Abstand zum Klickpunkt in Bildschirmpixeln
  ipcMain.handle('radar:drag', (_e, p) => {
    if (!panelMove || !p) return false;
    const v = visionCfg();
    if (p.phase === 'start') { panelDrag = { dx: v.panelDx, dy: v.panelDy }; return true; }
    if (!panelDrag) return false;
    const dx = Math.min(4000, Math.max(-4000, Math.round(panelDrag.dx + (Number(p.ddx) || 0))));
    const dy = Math.min(4000, Math.max(-4000, Math.round(panelDrag.dy + (Number(p.ddy) || 0))));
    cfg.data.vision = { ...v, panelDx: dx, panelDy: dy };
    positionPanel();
    if (p.phase === 'end') { cfg.save(); panelDrag = null; pushVisionInfo(); }
    return true;
  });
  // vom Erkennungs-Fenster
  ipcMain.handle('vision:map', (_e, p) => { if (radar && p) radar.setMap(p); return true; });
  ipcMain.handle('vision:turn', (_e, p) => {
    if (radar && p) {
      radar.setTurn(Number(p.turn)); visionTurn = { conf: Number(p.conf) || 0, ok: !!p.ok };
      const c = compass.update({ turn: Number(p.turn), ok: !!p.ok, labels: p.labels, W: Number(p.W) });
      radar.setHeading(c.deg);
    }
    return true;
  });
  // Blickrichtung von Hand setzen: ungefähre Himmelsrichtung (0 = N, 90 = O …); die Beschriftungen der Kompassleiste rasten dann genau ein
  ipcMain.handle('vision:compass', (_e, p) => {
    if (radar && p && p.anchor !== undefined) { const c = compass.anchor(Number(p.anchor)); radar.setHeading(c.deg); }
    if (p && p.reset) { compass.reset(); if (radar) radar.setHeading(null); }
    return { info: visionInfo() };
  });
  ipcMain.handle('vision:calibrate', (_e, p) => {
    if (!radar) return { ok: false, error: 'Die Erkennung läuft nicht.' };
    const r = radar.calibrate(Number(p && p.meters), p && p.num);
    if (r.ok) { cfg.data.vision = { ...visionCfg(), mapMeters: r.mapMeters }; cfg.save(); }
    return { ...r, config: visionCfg(), info: visionInfo() };
  });
  ipcMain.handle('vision:list', async (_e, p) => {
    if (!radar || !p || (!p.png && !p.rgb)) return { lines: [] };
    if (listBusy) return { lines: lastList, busy: true };
    listBusy = true;
    try {
      const scale = Number(p.scale) > 0 ? Number(p.scale) : 3;
      let lines = null, leaders;
      // 1) Zeile für Zeile über die Nummernspalte (findet auch den gelben Gruppenführer und folgt der wachsenden/schrumpfenden Liste)
      if (p.rgb && p.rgb.data) {
        try { const rr = await readListRows(p.rgb, getOcr(), { k: Number(p.k) > 0 ? Number(p.k) : 1, scale, state: listRowCache }); lines = rr.lines; leaders = rr.leaders; } catch (_) { lines = null; }
        if (lines && !lines.length) lines = null;
      }
      // 2) Zur Gegenprobe (alle paar Sekunden) und als Notweg: die ganze Liste auf einmal lesen und fehlende Zeilen ergänzen
      if (p.png) {
        const raw = await getOcr().recognize(Buffer.from(p.png), { psm: '6', whitelist: '' });
        let full = raw;
        try { full = withNumbers(raw, p.rgb, scale); } catch (_) { /* Zusatz */ }
        if (!lines) { lines = full; leaders = undefined; listFullAgree = false; }
        else {
          const have = new Set(lines.map(l => parseInt(l.text, 10)));
          const extra = full.filter(l => { const e = Minimap.parseSquadList([l])[0]; return e && !have.has(e.num); });
          listFullAgree = extra.length === 0;
          lines = lines.concat(extra);
        }
      } else if (!lines) return { lines: lastList, need: 'png' };
      lastList = lines.map(l => l.text);
      let hues = {};
      try { hues = listHues(lines, p.rgb, scale); } catch (_) { /* Farben sind nur ein Zusatz */ }
      radar.setList(lines, { h: Number(p.h) > 0 ? Number(p.h) : 0, hues, leaders, authoritative: leaders !== undefined && listFullAgree });
      pushHues();
      return { lines: lastList };
    } catch (e) { return { lines: lastList, error: 'Squad-Liste: ' + e.message }; }
    finally { listBusy = false; }
  });
  ipcMain.handle('vision:status', (_e, p) => { visionCap = { ...visionCap, ...(p || {}) }; return true; });
  ipcMain.handle('vision:thumb', (_e, p) => { push('vision:preview', p); return true; });
  ipcMain.handle('vision:debug', (_e, on) => {
    visionDebug = !!on;
    if (visionWin && !visionWin.isDestroyed()) visionWin.webContents.send('vision:cmd', { cmd: 'debug', debug: visionDebug });
    return visionDebug;
  });
  ipcMain.handle('vision:clear', () => { if (radar) radar.clear(); listRowCache.clear(); lastList = []; sentHues = ''; return true; });
  ipcMain.handle('vision:snapshot', () => new Promise(resolve => {
    if (!visionWin || visionWin.isDestroyed()) return resolve({ ok: false, error: 'Die Erkennung läuft nicht.' });
    pendingSnap = resolve;
    visionWin.webContents.send('vision:cmd', { cmd: 'snap' });
    setTimeout(() => { if (pendingSnap === resolve) { pendingSnap = null; resolve({ ok: false, error: 'Keine Antwort vom Aufnahme-Fenster.' }); } }, 8000);
  }));
  ipcMain.handle('vision:save', (_e, p) => {
    try {
      const dir = path.join(app.getPath('userData'), 'vision-debug');
      fs.mkdirSync(dir, { recursive: true });
      const base = path.join(dir, 'frame-' + new Date().toISOString().replace(/[:.]/g, '-'));
      fs.writeFileSync(base + '.png', Buffer.from(p.png));
      fs.writeFileSync(base + '.json', JSON.stringify(p.info || {}, null, 2));
      const r = { ok: true, file: base + '.png' };
      if (pendingSnap) { pendingSnap(r); pendingSnap = null; }
      return r;
    } catch (e) { const r = { ok: false, error: e.message }; if (pendingSnap) { pendingSnap(r); pendingSnap = null; } return r; }
  });

  // ---- Sounds
  const saveSounds = next => { cfg.data.sounds = next; cfg.save(); return publicState(); };

  ipcMain.handle('sound:set-general', (_e, patch) => saveSounds(soundCfg.patchGeneral(cfg.data.sounds, patch)));
  ipcMain.handle('sound:set-player', (_e, { id, sound }) => saveSounds(soundCfg.setPlayer(cfg.data.sounds, String(id), sound)));
  ipcMain.handle('sound:set-setting', (_e, { sound, key, value }) => saveSounds(soundCfg.setSetting(cfg.data.sounds, sound, key, value)));
  ipcMain.handle('sound:reset-setting', (_e, sound) => saveSounds(soundCfg.resetSetting(cfg.data.sounds, sound)));
  ipcMain.handle('sound:rename', (_e, { id, name }) => saveSounds(soundCfg.renameCustom(cfg.data.sounds, id, name)));
  ipcMain.handle('sound:remove', (_e, id) => saveSounds(soundCfg.removeCustom(cfg.data.sounds, soundDir(), id)));

  // Dateien über den Auswahldialog
  ipcMain.handle('sound:import', async () => {
    const r = await dialog.showOpenDialog(mainWin, {
      title: 'Eigene Sounds auswählen',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Audio', extensions: soundCfg.EXTS.map(e => e.slice(1)) }],
    });
    if (r.canceled) return { added: [], errors: [], state: publicState() };
    return importFiles(r.filePaths.map(f => ({ name: path.basename(f), read: () => fs.readFileSync(f), size: () => fs.statSync(f).size })));
  });

  // Dateien per Drag & Drop (Inhalt kommt aus dem Fenster)
  ipcMain.handle('sound:import-data', (_e, files) => importFiles((files || []).map(f => {
    const buf = Buffer.from(f.data);
    return { name: String(f.name || ''), read: () => buf, size: () => buf.length };
  })));

  function importFiles(list) {
    const added = [], errors = [];
    for (const f of list) {
      try {
        const bad = soundCfg.checkFile(f.name, f.size());      // vor dem Lesen prüfen (Größe)
        if (bad) throw new Error(bad);
        const { sounds, entry } = soundCfg.addCustom(cfg.data.sounds, soundDir(), f.name, f.read());
        cfg.data.sounds = sounds;
        added.push({ id: entry.id, name: entry.name });
      } catch (e) { errors.push(`${f.name}: ${e.message}`); }
    }
    cfg.save();
    if (added.length) log(`Sounds: ${added.length} eigene Datei(en) hinzugefügt`);
    return { added, errors, state: publicState() };
  }

  // Rohdaten einer eigenen Datei (Vorhören im Hauptfenster und Abspielen im Overlay)
  ipcMain.handle('sound:data', (_e, id) => {
    const buf = soundCfg.readCustom(cfg.data.sounds, soundDir(), String(id));
    if (!buf) throw new Error('Sound-Datei nicht gefunden');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.length);
  });
}

function getOcr() {
  if (!ocr) ocr = createOcr({ createWorker: require('tesseract.js').createWorker, cacheDir: path.join(app.getPath('userData'), 'ocr') });
  return ocr;
}

// ---------------------------------------------------------------- Squad-Radar per Bildschirmaufnahme (Minimap)
// Ein verstecktes Fenster nimmt das Spiel auf, liest die Minimap (grüne Squad-Blasen mit Nummer) und die Squad-Liste (Nummer → Name).
// Ein durchklickbares Panel über der Minimap zeigt pro Squad-Mitglied Richtung, Entfernung und Name. Es wird nur der Bildschirm gelesen.
const VISION_DEFAULTS = {
  enabled: false, sourceId: '', sourceName: 'PlanetSide 2',
  map: { x: 0.0143, y: 0.7255, w: 0.1365, h: 0.2365 },     // Kartenfläche (ohne Kompassleiste) als Anteil des Bildes
  list: { x: 0.150, y: 0.62, w: 0.105, h: 0.365 },         // Squad-Liste: hoch genug für 12 Spieler; die Liste wächst/schrumpft je nach Squadgröße
  rotates: false,         // false (Standard im Spiel): Karte fest nach Norden; true: Karte dreht sich mit dir (oben = vorwärts)
  rv: 3,                  // Einstellungsversion (ab 2 „Norden fest“, ab 3 hohe Listenfläche)
  mapMeters: 300,         // Breite der Karte in Metern (hängt vom Zoom ab; per „Eichen“ einstellbar)
  lostSec: 30, selfNum: 0, panelDx: 0, panelDy: 0,
  panelCapture: true,     // Panel erscheint in Screenshots/Aufnahmen (Win+Shift+S); die Erkennung blendet seinen Bereich dann aus
};
const visionCfg = () => {
  const c = { ...VISION_DEFAULTS, ...(cfg.data.vision || {}) };
  c.map = cleanRect(c.map, VISION_DEFAULTS.map); c.list = cleanRect(c.list, VISION_DEFAULTS.list);
  if (!(Number(c.rv) >= 2)) { c.rotates = false; c.rv = 2; }     // frühere Versionen nahmen eine mitdrehende Karte an
  if (c.rv < 3) {                                                // bis 4.9.3: kleine Listenfläche – auf die hohe umstellen, wenn sie noch dem alten Standard entsprach
    const L = c.list, o = { x: 0.150, y: 0.822, w: 0.105, h: 0.153 };
    if (Math.abs(L.x - o.x) < 0.01 && Math.abs(L.y - o.y) < 0.02 && Math.abs(L.w - o.w) < 0.01) c.list = { ...VISION_DEFAULTS.list, x: L.x, w: L.w };
    c.rv = 3;
  }
  return c;
};
function cleanRect(r, fallback) {
  const f = fallback || { x: 0, y: 0, w: 0.1, h: 0.1 };
  const n = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
  let x = Math.min(0.98, Math.max(0, n(r && r.x, f.x))), y = Math.min(0.98, Math.max(0, n(r && r.y, f.y)));
  let w = Math.min(1 - x, Math.max(0.02, n(r && r.w, f.w))), h = Math.min(1 - y, Math.max(0.02, n(r && r.h, f.h)));
  return { x: +x.toFixed(4), y: +y.toFixed(4), w: +w.toFixed(4), h: +h.toFixed(4) };
}

// ---- Crosshair: eigenes durchklickbares Fenster genau in der Bildschirmmitte (plus optionaler Versatz)
let crossWin = null;
const crosshairCfg = () => Crosshair.clean(cfg.data.crosshair);
function crosshairBounds() {
  const c = crosshairCfg(), d = pickDisplay().bounds, B = Crosshair.BOX;
  return { x: d.x + Math.round(d.width / 2) - B / 2 + c.dx, y: d.y + Math.round(d.height / 2) - B / 2 + c.dy, width: B, height: B };
}
function applyCrosshair() {
  const c = crosshairCfg();
  if (!c.enabled) { if (crossWin && !crossWin.isDestroyed()) crossWin.close(); crossWin = null; return; }
  if (!crossWin || crossWin.isDestroyed()) {
    const b = crosshairBounds();
    crossWin = new BrowserWindow({
      ...b, transparent: true, frame: false, resizable: false, movable: false, focusable: false, skipTaskbar: true, hasShadow: false, alwaysOnTop: true, show: false,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
    });
    crossWin.setIgnoreMouseEvents(true);
    crossWin.setAlwaysOnTop(true, 'screen-saver');
    crossWin.setVisibleOnAllWorkspaces(true);
    crossWin.loadFile(path.join(__dirname, 'renderer', 'crosshair.html'));
    crossWin.webContents.on('did-finish-load', () => { if (crossWin && !crossWin.isDestroyed()) { crossWin.setBounds(crosshairBounds()); crossWin.webContents.send('crosshair', crosshairCfg()); crossWin.showInactive(); } });
    crossWin.on('closed', () => { crossWin = null; });
    return;
  }
  crossWin.setBounds(crosshairBounds());
  crossWin.webContents.send('crosshair', c);
}

// ---- Pfeilring um das Fadenkreuz: eigenes durchklickbares Fenster um die Bildschirmmitte (folgt dem Versatz des Crosshairs)
let ringWin = null;
const ringCfg = () => Ring.clean(cfg.data.ring);
function ringBounds() {
  const c = ringCfg(), x = crosshairCfg(), d = pickDisplay().bounds, B = Ring.BOX;
  const ox = (c.follow ? x.dx : 0) + c.dx, oy = (c.follow ? x.dy : 0) + c.dy;
  return { x: d.x + Math.round(d.width / 2) - B / 2 + ox, y: d.y + Math.round(d.height / 2) - B / 2 + oy, width: B, height: B };
}
function applyRing() {
  const c = ringCfg();
  if (!c.enabled) { if (ringWin && !ringWin.isDestroyed()) ringWin.close(); ringWin = null; return; }
  if (!ringWin || ringWin.isDestroyed()) {
    const b = ringBounds();
    ringWin = new BrowserWindow({
      ...b, transparent: true, frame: false, resizable: false, movable: false, focusable: false, skipTaskbar: true, hasShadow: false, alwaysOnTop: true, show: false,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    });
    ringWin.setIgnoreMouseEvents(true);
    ringWin.setAlwaysOnTop(true, 'screen-saver');
    ringWin.setVisibleOnAllWorkspaces(true);
    ringWin.loadFile(path.join(__dirname, 'renderer', 'ring.html'));
    ringWin.webContents.on('did-finish-load', () => { if (ringWin && !ringWin.isDestroyed()) { ringWin.setBounds(ringBounds()); ringWin.webContents.send('ringcfg', ringCfg()); ringWin.showInactive(); } });
    ringWin.on('closed', () => { ringWin = null; });
    return;
  }
  ringWin.setBounds(ringBounds());
  ringWin.webContents.send('ringcfg', c);
}

let visionWin = null;
let panelWin = null;
let panelMove = false;      // Verschiebe-Modus: Panel nimmt Mausklicks an
let panelDrag = null;
let panelHover = false;     // Maus ist auf dem Schloss
const MOVE_KEY = 'CommandOrControl+Alt+M';
let radar = null;
let visionSource = null;
let visionTimer = null;
let visionInfoTimer = null;
let visionDebug = false;
let visionCap = { capturing: false, error: null, w: 0, h: 0, how: null };
let visionError = null;
let pendingSnap = null;
let listBusy = false;
let visionTurn = { conf: 0, ok: false };
const compass = new Compass();
let sentHues = '';
const listRowCache = new Map();
let listFullAgree = false;     // die letzte Gegenprobe (ganze Liste) fand keine Zeile mehr als das zeilenweise Lesen
let lastList = [];
let panelRows = -1;

// Namen, gegen die die Squad-Liste abgeglichen wird: angeklickte Spieler und die Outfit-Liste
function visionNames() {
  const seen = new Set();
  const out = [];
  const add = (id, name) => { if (id && name && !seen.has(String(id))) { seen.add(String(id)); out.push({ id: String(id), name }); } };
  for (const [id, p] of Object.entries(cfg.data.tracked || {})) add(id, p.name);
  for (const m of rosterMembers()) add(m.id, m.name);
  const me = selfInfo(); if (me) add(me.id, me.name);
  return out.slice(0, 800);
}

async function listSources(thumbs) {
  if (!desktopCapturer) return [];
  const src = await desktopCapturer.getSources({ types: ['window', 'screen'], thumbnailSize: thumbs ? { width: 240, height: 135 } : { width: 0, height: 0 }, fetchWindowIcons: false });
  return src.map(s => ({ id: s.id, name: s.name, screen: /^screen:/.test(s.id), thumb: thumbs && s.thumbnail && !s.thumbnail.isEmpty() ? s.thumbnail.toDataURL() : null, raw: s }));
}

async function resolveSource() {
  const v = visionCfg();
  const all = await listSources(false);
  const byId = v.sourceId && all.find(s => s.id === v.sourceId && (!v.sourceName || s.name === v.sourceName || /^screen:/.test(s.id)));
  const wanted = String(v.sourceName || '').toLowerCase();
  const byName = wanted && all.find(s => !s.screen && s.name.toLowerCase().includes(wanted));
  return byId || byName || (v.sourceId && all.find(s => s.id === v.sourceId)) || null;
}

// Das Panel (Pfeile + Entfernung) sitzt direkt rechts neben der Squad-Liste und ist so hoch wie diese; die Zeilen richten sich nach der Lage
// der Namen in der Liste. Annahme: das Spiel füllt den gewählten Monitor. panelDx/panelDy verschieben es von Hand (Schloss).
const PANEL_W = 128, PANEL_PAD = 6;
function panelBounds() {
  const v = visionCfg(), d = pickDisplay().bounds, L = v.list;
  const height = Math.max(60, Math.round(L.h * d.height));
  const x = Math.min(d.x + d.width - PANEL_W, d.x + Math.round((L.x + L.w) * d.width) + PANEL_PAD + v.panelDx);
  const y = d.y + Math.round(L.y * d.height) + v.panelDy;
  return { x, y, width: PANEL_W, height };
}
// Bereich des Panels als Anteil des Bildschirms (mit etwas Rand) – die Erkennung schwärzt ihn, damit das Panel nicht mitgelesen wird
function panelMask() {
  const v = visionCfg();
  if (!panelInCapture()) return null;
  const d = pickDisplay().bounds, b = panelBounds(panelRows < 0 ? 3 : panelRows), pad = 4;
  const f = (n, t) => +Math.min(1, Math.max(0, n / t)).toFixed(4);
  return { x: f(b.x - d.x - pad, d.width), y: f(b.y - d.y - pad, d.height), w: f(b.width + 2 * pad, d.width), h: f(b.height + 2 * pad, d.height) };
}
// setContentProtection gibt es nur unter Windows/macOS; unter Linux ist das Panel immer in Aufnahmen sichtbar
const panelInCapture = () => visionCfg().panelCapture || IS_LINUX;
function pushMask() { const m = panelMask(); sendVisionCmd({ cmd: 'cfg', mask: m || null }); }
// Gesperrt: Panel ist durchklickbar (die Mausbewegung wird trotzdem weitergereicht, damit das Schloss erkannt wird).
// Entsperrt oder Maus auf dem Schloss: Panel nimmt Klicks an.
function applyPanelMouse() {
  if (!panelWin || panelWin.isDestroyed()) return;
  if (panelMove || panelHover) panelWin.setIgnoreMouseEvents(false);
  else panelWin.setIgnoreMouseEvents(true, { forward: true });
}
function setPanelMove(on) {
  panelMove = !!on && !!(panelWin && !panelWin.isDestroyed());
  applyPanelMouse();
  pushVisionInfo();
}
function savePanelPos(dx, dy) {
  const v = visionCfg();
  cfg.data.vision = { ...v, panelDx: Math.round(dx), panelDy: Math.round(dy) };
  cfg.save();
}
function positionPanel(n) {
  if (!panelWin || panelWin.isDestroyed()) return;
  if (n !== undefined) panelRows = n;
  panelWin.setBounds(panelBounds(panelRows < 0 ? 3 : panelRows));
  if (panelInCapture()) pushMask();
  positionLock();
}

function createPanelWin() {
  if (panelWin && !panelWin.isDestroyed()) return;
  const b = panelBounds(3);
  panelWin = new BrowserWindow({
    x: b.x, y: b.y, width: b.width, height: b.height,
    transparent: true, frame: false, resizable: false, movable: false, focusable: false, skipTaskbar: true, hasShadow: false,
    alwaysOnTop: true, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  panelMove = false; panelHover = false;
  panelWin.setIgnoreMouseEvents(true, { forward: true });
  panelWin.setAlwaysOnTop(true, 'screen-saver');
  panelWin.setVisibleOnAllWorkspaces(true);
  if (panelWin.setContentProtection) panelWin.setContentProtection(!visionCfg().panelCapture);   // standardmäßig sichtbar in Screenshots; abschaltbar
  panelWin.loadFile(path.join(__dirname, 'renderer', 'radar.html'));
  panelWin.webContents.on('did-finish-load', () => { if (panelWin) { positionPanel(); panelWin.showInactive(); } });
  panelWin.on('closed', () => { panelWin = null; panelMove = false; panelHover = false; closeLockWin(); });
  if (IS_LINUX) createLockWin();
}

// Linux: setIgnoreMouseEvents(…, { forward }) gibt es dort nicht, das Schloss im durchklickbaren Panel würde nie Mausereignisse bekommen.
// Darum sitzt das Schloss hier in einem eigenen kleinen Fenster über dem Panel.
let lockWin = null;
let panelLockY = -1;      // Höhe des Schlosses im Panel (px ab Panel-Oberkante): knapp über der ersten Zeile
const lockBounds = () => { const b = panelBounds(panelRows < 0 ? 3 : panelRows); return { x: b.x + 7, y: b.y + (panelLockY >= 0 ? panelLockY : Math.round(b.height * 0.55)) + 5, width: 22, height: 20 }; };
function createLockWin() {
  if (lockWin && !lockWin.isDestroyed()) return;
  lockWin = new BrowserWindow({
    ...lockBounds(), frame: false, resizable: false, movable: false, skipTaskbar: true, hasShadow: false, alwaysOnTop: true, show: false, focusable: false, backgroundColor: '#0c2230',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  lockWin.setAlwaysOnTop(true, 'screen-saver');
  lockWin.loadFile(path.join(__dirname, 'renderer', 'lock.html'));
  lockWin.webContents.on('did-finish-load', () => { if (lockWin && !lockWin.isDestroyed()) { lockWin.setBounds(lockBounds()); lockWin.showInactive(); if (lockWin.moveTop) lockWin.moveTop(); lockWin.webContents.send('lock', { move: panelMove }); } });
  lockWin.on('closed', () => { lockWin = null; });
}
function closeLockWin() { if (lockWin && !lockWin.isDestroyed()) lockWin.close(); lockWin = null; }
function positionLock() { if (lockWin && !lockWin.isDestroyed()) lockWin.setBounds(lockBounds()); }

// Chromium verlangt für getDisplayMedia eine Benutzeraktion; executeJavaScript(…, true) zählt als solche.
// Farbtöne der Namen in der Liste (= Farbe der Blasen) an die Erkennung geben, sobald sie sich ändern
function pushHues() {
  if (!radar) return;
  const h = radar.hues(), key = h.join(',');
  if (key === sentHues) return;
  sentHues = key;
  sendVisionCmd({ cmd: 'cfg', hues: h });
}

function sendVisionCmd(cmd) {
  if (!visionWin || visionWin.isDestroyed()) return;
  const go = () => { if (visionWin && !visionWin.isDestroyed()) visionWin.webContents.send('vision:cmd', { ...cmd, debug: visionDebug }); };
  try { Promise.resolve(visionWin.webContents.executeJavaScript('0', true)).then(go, go); } catch (_) { go(); }
}

function createVisionWin(cmd) {
  if (visionWin && !visionWin.isDestroyed()) { sendVisionCmd(cmd); return; }
  visionWin = new BrowserWindow({
    width: 480, height: 300, show: false, skipTaskbar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  visionWin.loadFile(path.join(__dirname, 'renderer', 'vision.html'));
  // Der Aufnahme-Start braucht in Chromium ggf. eine Benutzeraktion: executeJavaScript(..., true) gilt als solche
  visionWin.webContents.on('did-finish-load', () => sendVisionCmd(cmd));
  visionWin.on('closed', () => { visionWin = null; });
}

function pushVisionInfo() {
  push('vision:info', visionInfo());
}
function visionInfo() {
  const v = visionCfg();
  return {
    enabled: v.enabled, running: !!(visionWin && visionCap.capturing), error: visionError || visionCap.error || null,
    source: visionSource ? visionSource.name : null, frame: visionCap.w ? `${visionCap.w}×${visionCap.h}` : null, how: visionCap.how,
    radar: radar ? { ...radar.info(), turnOk: visionTurn.ok, turnConf: visionTurn.conf } : null, names: visionNames().length, compass: compass.get(),
    panel: { dx: v.panelDx, dy: v.panelDy, move: panelMove, capture: panelInCapture(), captureLocked: IS_LINUX, key: MOVE_KEY, shortcut: moveKeyOk },
  };
}

let moveKeyOk = false;
function registerMoveKey() {
  unregisterMoveKey();
  try { if (globalShortcut && globalShortcut.register) moveKeyOk = !!globalShortcut.register(MOVE_KEY, () => setPanelMove(!panelMove)); } catch (_) { moveKeyOk = false; }
}
function unregisterMoveKey() {
  try { if (moveKeyOk && globalShortcut && globalShortcut.unregister) globalShortcut.unregister(MOVE_KEY); } catch (_) { /* egal */ }
  moveKeyOk = false;
}

function sendPanel() {
  if (!radar) return;
  const havePanel = panelWin && !panelWin.isDestroyed(), haveRing = ringWin && !ringWin.isDestroyed();
  if (!havePanel && !haveRing) return;
  const view = radar.rows();
  if (haveRing) ringWin.webContents.send('ring', { rows: view.rows, headingKnown: view.headingKnown });
  if (!havePanel) return;
  view.info = radar.info();
  view.headingName = compass.get().name;
  {
    const hgt = panelBounds().height, ys = view.rows.filter(r => r.y != null).map(r => r.y * hgt - 10);
    const ly = ys.length ? Math.max(4, Math.min(hgt - 26, Math.round(Math.min(...ys) - 28))) : Math.round(hgt * 0.55);
    view.lockY = ly;
    if (ly !== panelLockY) { panelLockY = ly; positionLock(); }
  }
  view.move = panelMove; view.key = MOVE_KEY; view.noLock = !!(lockWin && !lockWin.isDestroyed());
  if (view.noLock) lockWin.webContents.send('lock', { move: panelMove });
  panelWin.webContents.send('radar', view);
}

async function applyVision() {
  const v = visionCfg();
  if (!radar) radar = new Radar({ getNames: visionNames, getSelf: selfInfo });
  radar.configure(v);
  clearInterval(visionTimer); clearInterval(visionInfoTimer);
  if (!v.enabled) {
    visionError = null; visionCap = { capturing: false, error: null, w: 0, h: 0, how: null };
    if (visionWin && !visionWin.isDestroyed()) { visionWin.webContents.send('vision:cmd', { cmd: 'stop' }); visionWin.close(); }
    if (panelWin && !panelWin.isDestroyed()) panelWin.close();
    panelMove = false; panelHover = false; unregisterMoveKey();
    radar.clear(); listRowCache.clear(); lastList = []; compass.reset(); sentHues = '';
    if (ringWin && !ringWin.isDestroyed()) ringWin.webContents.send('ring', { rows: [], headingKnown: false });
    pushVisionInfo();
    return;
  }
  let src = null;
  try { src = await resolveSource(); } catch (e) { visionError = 'Quellen nicht lesbar: ' + e.message; }
  if (!src) {
    visionError = visionError || `Keine Aufnahmequelle gefunden (gesucht: „${v.sourceName || v.sourceId || '–'}“). Starte PlanetSide 2 oder wähle den Monitor.`;
    pushVisionInfo();
    return;
  }
  visionError = null;
  visionSource = src;
  if (electronSession && electronSession.defaultSession && electronSession.defaultSession.setDisplayMediaRequestHandler) {
    electronSession.defaultSession.setDisplayMediaRequestHandler((_req, cb) => cb({ video: visionSource.raw }));
  }
  panelRows = -1;
  createPanelWin();
  registerMoveKey();
  createVisionWin({ cmd: 'start', sourceId: src.id, map: v.map, list: v.list, mask: panelMask(), hues: radar.hues() });
  visionTimer = setInterval(sendPanel, 50);
  visionInfoTimer = setInterval(pushVisionInfo, 1000);
  pushVisionInfo();
}

// ---------------------------------------------------------------- Start
function createMain() {
  Menu.setApplicationMenu(null);
  mainWin = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#0e1118',
    title: 'PS2 Squad Tracker',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWin.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWin.on('closed', () => { mainWin = null; app.quit(); });
}

// Statistik in einem eigenen, frei verschiebbaren Fenster (Hauptfenster darf offen bleiben oder minimiert werden)
function openSessionWin() {
  if (sessionWin && !sessionWin.isDestroyed()) {
    if (sessionWin.isMinimized()) sessionWin.restore();
    sessionWin.show(); sessionWin.focus();
    return;
  }
  const b = cfg.data.sessionWin || {};
  const fits = b.x != null && b.y != null && screen.getAllDisplays().some(d => {
    const r = d.workArea;
    return b.x + 100 > r.x && b.x < r.x + r.width - 100 && b.y + 50 > r.y && b.y < r.y + r.height - 50;
  });
  sessionWin = new BrowserWindow({
    width: Math.max(700, b.width || 1000),
    height: Math.max(500, b.height || 760),
    ...(fits ? { x: b.x, y: b.y } : {}),
    minWidth: 620,
    minHeight: 420,
    backgroundColor: '#0e1118',
    title: 'Session-Statistik – PS2 Squad Tracker',
    alwaysOnTop: !!cfg.data.sessionPin,
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  sessionWin.setMenu(null);
  sessionWin.loadFile(path.join(__dirname, 'renderer', 'session.html'));
  const w = sessionWin;
  let saveT = null;
  const saveBounds = () => {
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      if (w.isDestroyed() || w.isMinimized() || w.isMaximized()) return;
      cfg.data.sessionWin = w.getBounds(); cfg.save();
    }, 500);
  };
  w.on('resize', saveBounds);
  w.on('move', saveBounds);
  w.on('closed', () => { clearTimeout(saveT); if (sessionWin === w) sessionWin = null; });
}

app.whenReady().then(() => {
  cfg = new ConfigStore(path.join(app.getPath('userData'), 'config.json'));
  roster = cfg.data.rosterCache || null;
  makeClient();

  tracker = new Tracker({ fallbackSeconds: cfg.data.fallbackSeconds });
  tracker.setClasses(cfg.data.classes);
  tracker.setTracked(cfg.data.tracked);
  tracker.on('death', d => {
    log(`☠ ${d.name} (${d.className}) gefallen`);
    sendToast({ type: 'death', ...d });
  });
  tracker.on('alive', a => {
    log(`♥ ${a.name} lebt wieder (${a.reason})`);
    sendToast({ type: 'alive', characterId: a.characterId });
  });
  setInterval(() => tracker.tick(), 1000);

  sessionStore = new SessionStore(path.join(app.getPath('userData'), 'sessions.json'));
  setInterval(() => { if (sessionDirty) { sessionDirty = false; push('session', sessionView()); } }, 2000);
  setInterval(persistSession, 30000);
  setInterval(sessionLookups, 5000);
  app.on('before-quit', persistSession);

  stream = new Stream({ WebSocketImpl: WebSocket, serviceId: effectiveServiceId(cfg.data.serviceId) });
  stream.on('state', v => {
    status.stream = v; log(v ? 'EventStream verbunden' : 'EventStream getrennt'); pushStatus();
    if (diag) {
      if (!v && !diag.downAt) { diag.downAt = Date.now(); diag.drops++; }
      if (v && diag.downAt) { diag.downMs += Date.now() - diag.downAt; diag.downAt = null; }
      sessionDirty = true;
    }
  });
  stream.on('log', m => log(m));
  stream.on('event', ev => {
    status.events++;
    if (status.events % 25 === 1) pushStatus();
    if (diag) {
      diag.events++; diag.lastEventAt = Date.now();
      if (ev.event_name === 'GainExperience' && session.players.has(String(ev.character_id))) { diag.xpEvents++; diag.lastXpAt = Date.now(); }
    }
    tracker.handle(ev);
    // Jemand aus der Liste loggt sich ein, der noch nicht in der Statistik ist -> ab jetzt mitzählen (Zeit ab dem Login-Event)
    if (ev.event_name === 'PlayerLogin' && !statsSeen.has(String(ev.character_id)) && rosterMembers().some(m => m.id === String(ev.character_id))) {
      const m = rosterMembers().find(x => x.id === String(ev.character_id));
      statsSeen.set(String(ev.character_id), { name: m.name, faction: m.faction });
      syncStats();
    }
    if (session.handle(ev)) sessionDirty = true;
  });
  stream.start();
  {
    const old = sessionStore.current;
    startSession(old && Date.now() - (old.updatedAt || 0) < SESSION_RESUME_MS ? Session.restore(old) : null);
    syncStats();
  }

  obs = createObsServer({
    WebSocketServer: WebSocket.Server,
    overlayFile: path.join(__dirname, 'renderer', 'overlay.html'),
    scriptFile: path.join(__dirname, 'renderer', 'sounds.js'),
    getSync: () => [...toastState.values()],
    getSound: id => {
      const buf = soundCfg.readCustom(cfg.data.sounds, soundDir(), id);
      const e = cfg.data.sounds.custom.find(c => c.id === id);
      return buf && e ? { buf, mime: soundCfg.mimeOf(e.file) } : null;
    },
  });
  if (cfg.data.obsEnabled) obs.start();

  setupIpc();
  setupUpdater();
  createMain();
  createOverlay();
  if (visionCfg().enabled) applyVision().catch(e => log('Erkennung: ' + e.message));
  applyCrosshair();
  applyRing();

  refreshRoster('Start');
  refreshTimer = setInterval(() => refreshRoster('auto'), REFRESH_MS);
  nextRefresh();
});

app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => { unregisterMoveKey(); clearInterval(refreshTimer); clearInterval(visionTimer); clearInterval(visionInfoTimer); if (ocr) ocr.close(); if (stream) stream.stop(); if (obs) obs.stop(); });
