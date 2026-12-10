// Update-Anzeige: Knopf in der Kopfzeile + Fenster mit Version, Prüfen, Herunterladen, Neustart.
(function () {
  'use strict';
  const U = { api: null, st: null };
  const $ = id => document.getElementById(id);

  function el(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k === 'class') e.className = v;
      else if (k === 'style') e.style.cssText = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (v === false || v === null || v === undefined) continue;
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids) if (kid !== null && kid !== undefined && kid !== false) e.append(kid);
    return e;
  }

  const MODE_TEXT = {
    installer: 'Installierte Version: Updates werden direkt im Programm geladen und beim Neustart eingespielt.',
    manual: 'Portable Version: Das Programm erkennt neue Versionen, der Download öffnet sich im Browser. Alte Datei einfach durch die neue ersetzen (Einstellungen bleiben erhalten).',
    dev: 'Aus dem Quellcode gestartet: Hier wird nur geprüft, ob es eine neuere Version gibt.',
  };

  // Text + Knöpfe passend zum Zustand (reine Funktion, damit sie sich testen lässt)
  function describe(st) {
    if (!st) return { line: 'Update-Funktion nicht verfügbar.', buttons: [] };
    const cur = 'Version ' + st.current;
    switch (st.status) {
      case 'unconfigured': return { line: 'Die Update-Quelle ist noch nicht eingerichtet (GitHub-Name in package.json eintragen, siehe ANLEITUNG-GITHUB.md).', buttons: [] };
      case 'checking': return { line: 'Suche nach Updates …', buttons: [] };
      case 'none': return { line: `${cur} – du bist auf dem neuesten Stand.`, buttons: ['check'] };
      case 'available': return { line: `Neue Version ${st.latest} verfügbar (du hast ${st.current}).`, buttons: [st.canInstall ? 'download' : 'open', 'release'] };
      case 'downloading': return { line: `Lade Version ${st.latest} … ${st.percent}%`, buttons: [] };
      case 'ready': return { line: `Version ${st.latest} ist geladen und wird beim Neustart installiert.`, buttons: ['install'] };
      case 'error': return { line: 'Fehler: ' + (st.error || 'unbekannt'), buttons: ['check'] };
      default: return { line: `${cur}${st.checkedAt ? '' : ' – noch nicht geprüft.'}`, buttons: ['check'] };
    }
  }
  function headerLabel(st) {
    if (!st) return { text: '⬆ Update', hot: false, show: false };
    if (st.status === 'available') return { text: `⬆ Update ${st.latest}`, hot: true, show: true };
    if (st.status === 'downloading') return { text: `⬇ ${st.percent}%`, hot: true, show: true };
    if (st.status === 'ready') return { text: '⟳ Neu starten', hot: true, show: true };
    return { text: 'v' + st.current, hot: false, show: true };
  }

  function build() {
    if ($('updModal')) return;
    const modal = el('div', { id: 'updModal', class: 'modal-back', style: 'display:none' },
      el('div', { class: 'modal small', style: 'width:min(560px,96vw)' },
        el('div', { class: 'modal-head' }, el('h3', {}, '⬆ Updates'), el('span', { style: 'flex:1' }), el('button', { id: 'updClose', onclick: close }, '✕')),
        el('div', { class: 'modal-body' },
          el('div', { id: 'updLine', style: 'font-size:15px;margin-bottom:10px' }),
          el('div', { id: 'updBar', style: 'height:8px;background:var(--line,#333);border-radius:4px;overflow:hidden;margin-bottom:10px;display:none' }, el('div', { id: 'updBarIn', style: 'height:100%;width:0;background:var(--accent,#4aa3ff)' })),
          el('div', { id: 'updBtns', style: 'display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px' }),
          el('pre', { id: 'updNotes', style: 'display:none;max-height:180px;overflow:auto;white-space:pre-wrap;background:rgba(255,255,255,.04);border:1px solid var(--line,#333);border-radius:6px;padding:8px;margin:0 0 12px;font:12px/1.4 inherit' }),
          el('label', { class: 'check', style: 'margin-bottom:8px' }, el('input', { type: 'checkbox', id: 'updAuto', onchange: e => U.api.invoke('update:auto', e.target.checked) }), 'Beim Start und alle paar Stunden automatisch nach Updates suchen'),
          el('div', { id: 'updMode', class: 'hint' }),
          el('div', { id: 'updRepo', class: 'hint', style: 'margin-top:4px' }))));
    document.body.append(modal);
    modal.addEventListener('click', e => { if (e.target === modal) close(); });
  }

  function btn(kind, st) {
    const go = fn => async () => { try { await fn(); } catch (_) { /* Zustand kommt über das Ereignis */ } };
    switch (kind) {
      case 'check': return el('button', { id: 'updCheck', onclick: go(() => U.api.invoke('update:check')) }, '⟳ Jetzt nach Updates suchen');
      case 'download': return el('button', { id: 'updDownload', class: 'primary', onclick: go(() => U.api.invoke('update:download')) }, '⬇ Version ' + st.latest + ' herunterladen');
      case 'open': return el('button', { id: 'updOpen', class: 'primary', onclick: go(() => U.api.invoke('update:download')) }, '⬇ Download im Browser öffnen');
      case 'install': return el('button', { id: 'updInstall', class: 'primary', onclick: go(() => U.api.invoke('update:install')) }, '⟳ Jetzt neu starten und installieren');
      case 'release': return el('button', { id: 'updRelease', onclick: go(() => U.api.invoke('update:release')) }, 'Was ist neu?');
      default: return null;
    }
  }

  function render() {
    const st = U.st, h = headerLabel(st), b = $('btnUpdate');
    if (b) { b.textContent = h.text; b.classList.toggle('primary', h.hot); b.title = h.hot ? 'Es gibt eine neue Version – klicken' : 'Version und Updates'; }
    if (!$('updModal')) return;
    const d = describe(st);
    $('updLine').textContent = d.line;
    const busy = st && st.status === 'downloading';
    $('updBar').style.display = busy ? 'block' : 'none';
    $('updBarIn').style.width = (busy ? st.percent : 0) + '%';
    const box = $('updBtns'); box.textContent = '';
    for (const k of d.buttons) { const x = btn(k, st); if (x) box.append(x); }
    const notes = $('updNotes'), has = st && st.notes && (st.status === 'available' || st.status === 'ready');
    notes.style.display = has ? 'block' : 'none'; notes.textContent = has ? st.notes : '';
    if (st) {
      $('updAuto').checked = !!st.auto;
      $('updMode').textContent = MODE_TEXT[st.mode] || '';
      $('updRepo').textContent = st.repo ? 'Quelle: github.com/' + st.repo : '';
    }
  }

  function set(st) { U.st = st; render(); }
  async function open() { build(); $('updModal').style.display = 'flex'; try { set(await U.api.invoke('update:state')); } catch (_) { render(); } }
  function close() { const m = $('updModal'); if (m) m.style.display = 'none'; }

  async function init({ api }) {
    U.api = api;
    const b = $('btnUpdate'); if (b) b.onclick = open;
    api.on('update', set);
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('updModal') && $('updModal').style.display !== 'none') close(); });
    try { set(await api.invoke('update:state')); } catch (_) { /* ohne Updater bleibt der Knopf einfach stehen */ }
  }
  window.UpdateUI = { init, open, close, describe, headerLabel, _state: U };
})();
