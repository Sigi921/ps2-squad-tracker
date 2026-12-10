'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const { createUpdater, compareVersions, detectMode, repoFromPackage, pickAsset } = require('../lib/updater');

const PKG = { build: { publish: [{ provider: 'github', owner: 'flo', repo: 'ps2-squad-tracker' }] } };

function mk(extra = {}) {
  const events = [], opened = [];
  let settings = { auto: true };
  const u = createUpdater({
    currentVersion: '4.10.0', pkg: PKG, isPackaged: true, platform: 'win32', env: {},
    emit: s => events.push(s), openExternal: async x => opened.push(x),
    getSettings: () => settings, setSettings: p => { settings = { ...settings, ...p }; },
    setTimer: () => {}, setIntervalFn: () => {},
    ...extra,
  });
  return { u, events, opened, get settings() { return settings; } };
}

test('Versionsvergleich', () => {
  assert.equal(compareVersions('4.10.0', '4.9.4'), 1);
  assert.equal(compareVersions('v4.9.4', '4.9.4'), 0);
  assert.equal(compareVersions('4.9.4', '4.10.0'), -1);
  assert.equal(compareVersions('4.10.0-beta', '4.10.0'), -1);
  assert.equal(compareVersions('5', '4.99.99'), 1);
});

test('Modus je nach Installationsart', () => {
  assert.equal(detectMode({ isPackaged: false, platform: 'win32', env: {} }), 'dev');
  assert.equal(detectMode({ isPackaged: true, platform: 'win32', env: { PORTABLE_EXECUTABLE_FILE: 'x.exe' } }), 'manual');
  assert.equal(detectMode({ isPackaged: true, platform: 'win32', env: {} }), 'installer');
  assert.equal(detectMode({ isPackaged: true, platform: 'linux', env: { APPIMAGE: '/a.AppImage' } }), 'installer');
  assert.equal(detectMode({ isPackaged: true, platform: 'linux', env: {} }), 'manual');
});

test('Repo aus package.json, Platzhalter gelten als nicht eingerichtet', () => {
  assert.deepEqual(repoFromPackage(PKG), { owner: 'flo', repo: 'ps2-squad-tracker' });
  assert.deepEqual(repoFromPackage({ repository: 'https://github.com/a/b.git' }), { owner: 'a', repo: 'b' });
  assert.equal(repoFromPackage({}), null);
  const m = mk({ pkg: { build: { publish: [{ provider: 'github', owner: 'DEIN-GITHUB-NAME', repo: 'x' }] } } });
  assert.equal(m.u.getState().status, 'unconfigured');
});

test('Asset-Auswahl: Setup/Portable/AppImage/tar.gz', () => {
  const a = [{ name: 'PS2-Squad-Tracker-4.11.0-portable.exe' }, { name: 'PS2-Squad-Tracker-Setup-4.11.0.exe' }, { name: 'PS2-Squad-Tracker-4.11.0.AppImage' }, { name: 'PS2-Squad-Tracker-4.11.0.tar.gz' }, { name: 'latest.yml' }];
  assert.match(pickAsset(a, { platform: 'win32', env: { PORTABLE_EXECUTABLE_FILE: 'x' } }).name, /portable/);
  assert.match(pickAsset(a, { platform: 'win32', env: {} }).name, /Setup/);
  assert.match(pickAsset(a, { platform: 'linux', env: {} }).name, /AppImage/);
  assert.equal(pickAsset([], { platform: 'linux', env: {} }), null);
});

test('Manuell (portable): neuere Version erkannt, Download öffnet nur GitHub-Adressen', async () => {
  const rel = { tag_name: 'v4.11.0', body: 'Neu: <b>Updates</b>', html_url: 'https://github.com/flo/ps2-squad-tracker/releases/tag/v4.11.0',
    assets: [{ name: 'PS2-Squad-Tracker-4.11.0-portable.exe', browser_download_url: 'https://github.com/flo/ps2-squad-tracker/releases/download/v4.11.0/x.exe' }] };
  const m = mk({ env: { PORTABLE_EXECUTABLE_FILE: 'C:/x.exe' }, fetchJson: async url => { assert.match(url, /repos\/flo\/ps2-squad-tracker\/releases\/latest/); return rel; } });
  const st = await m.u.check();
  assert.equal(st.status, 'available'); assert.equal(st.latest, '4.11.0'); assert.equal(st.mode, 'manual'); assert.equal(st.canInstall, false);
  assert.equal(st.notes, 'Neu: Updates');
  await m.u.download();
  assert.deepEqual(m.opened, ['https://github.com/flo/ps2-squad-tracker/releases/download/v4.11.0/x.exe']);
  assert.ok(m.events.length >= 2);
});

test('Manuell: gleiche Version = aktuell; fremde Download-Adresse wird verworfen', async () => {
  const same = mk({ env: { PORTABLE_EXECUTABLE_FILE: 'x' }, fetchJson: async () => ({ tag_name: 'v4.10.0', assets: [], html_url: 'https://github.com/a/b' }) });
  assert.equal((await same.u.check()).status, 'none');
  const evil = mk({ env: { PORTABLE_EXECUTABLE_FILE: 'x' }, fetchJson: async () => ({ tag_name: 'v9.0.0', html_url: 'https://evil.example/x', assets: [{ name: 'a-portable.exe', browser_download_url: 'https://evil.example/a.exe' }] }) });
  const st = await evil.u.check();
  assert.equal(st.status, 'available'); assert.equal(st.url, null);
  await evil.u.download(); assert.deepEqual(evil.opened, []);
});

test('Fehler beim Prüfen: sichtbar bei Klick, still beim Hintergrundcheck', async () => {
  const m = mk({ env: { PORTABLE_EXECUTABLE_FILE: 'x' }, fetchJson: async () => { throw new Error('GitHub antwortet mit 404'); } });
  const st = await m.u.check();
  assert.equal(st.status, 'error'); assert.match(st.error, /Kein Release/);
  const m2 = mk({ env: { PORTABLE_EXECUTABLE_FILE: 'x' }, fetchJson: async () => { throw new Error('getaddrinfo ENOTFOUND'); } });
  assert.equal((await m2.u.check({ silent: true })).status, 'idle');
});

test('Installer-Modus: electron-updater Ablauf prüfen → laden → neu starten', async () => {
  const au = new EventEmitter(); const calls = [];
  au.checkForUpdates = async () => { au.emit('checking-for-update'); au.emit('update-available', { version: '4.11.0', releaseNotes: 'Notiz' }); };
  au.downloadUpdate = async () => { au.emit('download-progress', { percent: 42.4 }); au.emit('update-downloaded', { version: '4.11.0' }); };
  au.quitAndInstall = (silent, run) => calls.push(['quit', silent, run]);
  const m = mk({ getAutoUpdater: () => au });
  assert.equal(m.u.getState().canInstall, true);
  let st = await m.u.check();
  assert.equal(st.status, 'available'); assert.equal(st.latest, '4.11.0'); assert.equal(au.autoDownload, false);
  assert.equal(m.u.install(), false, 'vor dem Laden nichts installieren');
  st = await m.u.download();
  assert.equal(st.status, 'ready');
  assert.ok(m.events.some(e => e.status === 'downloading' && e.percent === 42));
  assert.equal(m.u.install(), true);
  assert.deepEqual(calls, [['quit', true, true]]);
});

test('Installer-Modus: kein neues Update, Fehler vom Updater', async () => {
  const au = new EventEmitter();
  au.checkForUpdates = async () => { au.emit('checking-for-update'); au.emit('update-not-available', {}); };
  const m = mk({ getAutoUpdater: () => au });
  assert.equal((await m.u.check()).status, 'none');
  au.checkForUpdates = async () => { throw new Error('Cannot find latest.yml (404 Not Found)'); };
  const st = await m.u.check();
  assert.equal(st.status, 'error'); assert.match(st.error, /Kein Release/);
});

test('Automatisch-Schalter wird gespeichert; Start-Check nur wenn an', async () => {
  const timers = []; let fetched = 0;
  const m = mk({ env: { PORTABLE_EXECUTABLE_FILE: 'x' }, setTimer: f => timers.push(f), fetchJson: async () => { fetched++; return { tag_name: 'v4.10.0', assets: [] }; } });
  m.u.start();
  assert.equal(m.u.setAuto(false).auto, false); assert.equal(m.settings.auto, false);
  await timers[0](); await new Promise(r => setImmediate(r)); assert.equal(fetched, 0);
  m.u.setAuto(true); await timers[0](); await new Promise(r => setImmediate(r)); assert.equal(fetched, 1);
});

test('Oberfläche: Texte und Knöpfe je Zustand', () => {
  global.window = {};
  require('../renderer/updateui.js');
  const { describe, headerLabel } = global.window.UpdateUI;
  assert.deepEqual(describe({ status: 'available', latest: '4.11.0', current: '4.10.0', canInstall: true }).buttons, ['download', 'release']);
  assert.deepEqual(describe({ status: 'available', latest: '4.11.0', current: '4.10.0', canInstall: false }).buttons, ['open', 'release']);
  assert.deepEqual(describe({ status: 'ready', latest: '4.11.0' }).buttons, ['install']);
  assert.deepEqual(describe({ status: 'unconfigured' }).buttons, []);
  assert.match(describe({ status: 'none', current: '4.10.0' }).line, /neuesten Stand/);
  assert.equal(headerLabel({ status: 'available', latest: '4.11.0', current: '4.10.0' }).hot, true);
  assert.equal(headerLabel({ status: 'none', current: '4.10.0' }).text, 'v4.10.0');
  delete global.window;
});
