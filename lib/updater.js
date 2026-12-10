'use strict';
// Update-Funktion: fragt GitHub (Releases) nach einer neueren Version.
//  - 'installer'  (Windows-Setup / Linux-AppImage): electron-updater lädt das Update und installiert es beim Neustart.
//  - 'manual'     (portable EXE, tar.gz): neue Version wird erkannt, der Download öffnet sich im Browser (Datei ersetzen).
//  - 'dev'        (aus dem Quellcode gestartet): nur Prüfung über die GitHub-API, kein Einbauen.
// Alles Elektron-Spezifische wird von außen hereingereicht, damit sich das Modul ohne Electron testen lässt.

const PLACEHOLDER = /DEIN|YOUR|EXAMPLE|<|>/i;

function cleanVersion(v) { return String(v || '').trim().replace(/^v/i, ''); }

// -1 / 0 / 1; Vorabversionen (4.10.0-beta) zählen als kleiner als die fertige Version
function compareVersions(a, b) {
  const split = v => { const [core, pre] = cleanVersion(v).split('-'); return { n: core.split('.').map(x => parseInt(x, 10) || 0), pre: pre || '' }; };
  const x = split(a), y = split(b);
  for (let i = 0; i < Math.max(x.n.length, y.n.length, 3); i++) {
    const d = (x.n[i] || 0) - (y.n[i] || 0);
    if (d) return d < 0 ? -1 : 1;
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}

// Welche Art Update passt zu dieser Installation?
function detectMode({ isPackaged, platform, env }) {
  if (!isPackaged) return 'dev';
  if (env.PORTABLE_EXECUTABLE_FILE) return 'manual';          // portable EXE
  if (platform === 'linux') return env.APPIMAGE ? 'installer' : 'manual';   // AppImage ↔ tar.gz
  if (platform === 'win32') return 'installer';               // NSIS-Setup
  return 'manual';
}

// owner/repo aus package.json (build.publish oder repository)
function repoFromPackage(pkg) {
  const pub = pkg && pkg.build && pkg.build.publish;
  const first = Array.isArray(pub) ? pub[0] : pub;
  if (first && first.owner && first.repo) return { owner: String(first.owner), repo: String(first.repo) };
  const url = pkg && (typeof pkg.repository === 'string' ? pkg.repository : pkg.repository && pkg.repository.url);
  const m = url && /github\.com[/:]([^/]+)\/([^/.]+)/i.exec(url);
  return m ? { owner: m[1], repo: m[2] } : null;
}

function pickAsset(assets, { platform, env }) {
  const list = Array.isArray(assets) ? assets : [];
  const find = re => list.find(a => re.test(a.name || ''));
  if (platform === 'win32') return (env.PORTABLE_EXECUTABLE_FILE ? find(/portable\.exe$/i) : find(/setup.*\.exe$/i)) || find(/\.exe$/i) || null;
  if (platform === 'linux') return find(/\.AppImage$/i) || find(/\.tar\.gz$/i) || null;
  return null;
}

function safeGithubUrl(u) { return typeof u === 'string' && /^https:\/\/(github\.com|objects\.githubusercontent\.com)\//.test(u) ? u : null; }

function createUpdater(o) {
  const {
    currentVersion, pkg, platform = process.platform, env = process.env, isPackaged = false,
    getAutoUpdater = null,            // () => electron-updater autoUpdater
    fetchJson,                        // async (url) => Objekt
    openExternal = async () => {},
    emit = () => {},
    getSettings = () => ({ auto: true }),
    setSettings = () => {},
    log = () => {},
    now = () => Date.now(),
    setTimer = setTimeout, setIntervalFn = setInterval,
  } = o;

  const mode = detectMode({ isPackaged, platform, env });
  const repo = repoFromPackage(pkg);
  const configured = !!(repo && !PLACEHOLDER.test(repo.owner) && !PLACEHOLDER.test(repo.repo));
  let au = null, auWired = false;

  const S = {
    mode, current: cleanVersion(currentVersion), status: configured ? 'idle' : 'unconfigured',
    latest: null, notes: '', percent: 0, error: '', url: null, releaseUrl: null, checkedAt: 0,
    canInstall: mode === 'installer', auto: true, repo: configured ? `${repo.owner}/${repo.repo}` : '',
  };
  const view = () => ({ ...S, auto: !!getSettings().auto });
  const set = patch => { Object.assign(S, patch); emit(view()); };

  function wire() {
    if (auWired || mode !== 'installer' || !getAutoUpdater) return !!au;
    try { au = getAutoUpdater(); } catch (e) { log('Updater nicht ladbar: ' + e.message); au = null; }
    if (!au) return false;
    auWired = true;
    au.autoDownload = false;
    au.autoInstallOnAppQuit = true;
    au.allowPrerelease = false;
    au.on('checking-for-update', () => set({ status: 'checking', error: '' }));
    au.on('update-available', info => set({
      status: 'available', latest: cleanVersion(info.version), notes: notesOf(info.releaseNotes), checkedAt: now(), percent: 0,
      releaseUrl: repo ? `https://github.com/${repo.owner}/${repo.repo}/releases/tag/v${cleanVersion(info.version)}` : null,
    }));
    au.on('update-not-available', () => set({ status: 'none', latest: S.current, checkedAt: now() }));
    au.on('download-progress', p => set({ status: 'downloading', percent: Math.max(0, Math.min(100, Math.round(p.percent || 0))) }));
    au.on('update-downloaded', info => set({ status: 'ready', percent: 100, latest: cleanVersion(info.version || S.latest) }));
    au.on('error', e => set({ status: 'error', error: friendly(e), checkedAt: now() }));
    return true;
  }

  function notesOf(n) {
    if (!n) return '';
    const t = Array.isArray(n) ? n.map(x => x && x.note || '').join('\n') : String(n);
    return t.replace(/<[^>]*>/g, '').trim().slice(0, 2000);
  }
  function friendly(e) {
    const m = String((e && e.message) || e || 'Unbekannter Fehler');
    if (/404|Not Found|Cannot find latest/i.test(m)) return 'Kein Release gefunden. Ist das Repository öffentlich und wurde ein Release veröffentlicht (nicht nur ein Entwurf)?';
    if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|net::ERR/i.test(m)) return 'Keine Verbindung zu GitHub.';
    if (/rate limit|403/i.test(m)) return 'GitHub lehnt die Anfrage gerade ab (Limit). Später nochmal versuchen.';
    return m.split('\n')[0].slice(0, 300);
  }

  async function checkApi() {
    const rel = await fetchJson(`https://api.github.com/repos/${repo.owner}/${repo.repo}/releases/latest`);
    const latest = cleanVersion(rel && (rel.tag_name || rel.name));
    if (!latest) throw new Error('Release ohne Versionsnummer');
    const asset = pickAsset(rel.assets, { platform, env });
    const url = safeGithubUrl(asset && asset.browser_download_url) || safeGithubUrl(rel.html_url);
    const newer = compareVersions(latest, S.current) > 0;
    set({
      status: newer ? 'available' : 'none', latest, notes: notesOf(rel.body), checkedAt: now(), percent: 0, error: '',
      url, releaseUrl: safeGithubUrl(rel.html_url),
    });
  }

  let busy = false;
  async function check({ silent = false } = {}) {
    if (!configured) { set({ status: 'unconfigured' }); return view(); }
    if (busy || S.status === 'downloading' || S.status === 'ready') return view();
    busy = true;
    set({ status: 'checking', error: '' });
    try {
      if (mode === 'installer') {
        if (!wire()) throw new Error('Updater nicht verfügbar');
        await au.checkForUpdates();             // Ergebnis kommt über die Ereignisse
        if (S.status === 'checking') set({ status: 'none', latest: S.current, checkedAt: now() });
      } else {
        await checkApi();
      }
    } catch (e) {
      log('Update-Prüfung: ' + (e && e.message));
      set({ status: 'error', error: friendly(e), checkedAt: now() });
      if (silent) set({ status: 'idle', error: '' });   // beim stillen Hintergrundcheck keine Fehlermeldung aufdrängen
    } finally { busy = false; }
    return view();
  }

  async function download() {
    if (S.status !== 'available') return view();
    if (mode === 'installer') {
      try { set({ status: 'downloading', percent: 0 }); await au.downloadUpdate(); }
      catch (e) { set({ status: 'error', error: friendly(e) }); }
    } else {
      const u = S.url || S.releaseUrl;
      if (u) await openExternal(u);
    }
    return view();
  }

  function install() {
    if (S.status !== 'ready' || mode !== 'installer' || !au) return false;
    // isSilent: kein Setup-Fenster; forceRunAfter: Programm danach wieder starten
    au.quitAndInstall(true, true);
    return true;
  }

  async function openRelease() {
    const u = S.releaseUrl || (configured ? `https://github.com/${repo.owner}/${repo.repo}/releases` : null);
    if (u) await openExternal(u);
    return !!u;
  }

  function setAuto(on) { setSettings({ auto: !!on }); emit(view()); return view(); }

  let started = false;
  function start({ firstDelayMs = 8000, everyMs = 6 * 3600 * 1000 } = {}) {
    if (started) return; started = true;
    const tick = () => { if (getSettings().auto && mode !== 'dev') check({ silent: true }); };
    setTimer(tick, firstDelayMs);
    setIntervalFn(tick, everyMs);
  }

  return { getState: view, check, download, install, openRelease, setAuto, start, _mode: mode };
}

module.exports = { createUpdater, compareVersions, detectMode, repoFromPackage, pickAsset, cleanVersion };
