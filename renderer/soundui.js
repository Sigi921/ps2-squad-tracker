// Sounds-Fenster: Sound pro Spieler zuweisen, Sounds einstellen (Lautstärke, Länge, Wiederholungen), eigene Dateien laden.
(function () {
  'use strict';

  const SU = { api: null, getS: null, onState: null, engine: null, tab: 'players', durations: {}, playing: null };
  const FACTION = { 1: '#a45bd6', 2: '#2f7fe0', 3: '#d94444', 4: '#9aa3b5' };
  const MAX_BYTES = 15 * 1024 * 1024;
  const EXT_RE = /\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i;

  function el(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k === 'class') e.className = v;
      else if (k === 'style') e.style.cssText = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'value') e.value = v;
      else if (v === false || v === null || v === undefined) continue;
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids) if (kid !== null && kid !== undefined && kid !== false) e.append(kid);
    return e;
  }
  const $ = id => document.getElementById(id);
  const cfg = () => (SU.getS().config && SU.getS().config.sounds) || null;
  const tracked = () => SU.getS().tracked || {};

  function engine() {
    if (!SU.engine) {
      SU.engine = window.Sounds.createEngine({
        getBytes: id => SU.api.invoke('sound:data', id).then(u => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength)),
      });
    }
    return SU.engine;
  }

  function allSounds() {
    const c = cfg();
    return [
      ...window.Sounds.BUILTIN.map(b => ({ id: b.id, name: b.name, custom: false })),
      ...c.custom.map(x => ({ id: x.id, name: x.name, custom: true })),
    ];
  }

  // ---- Vorhören
  async function preview(soundId, btn) {
    const e = engine();
    if (SU.playing === soundId) { e.stop('preview'); SU.playing = null; paintPlayButtons(); return; }
    const spec = window.Sounds.resolveSpec({ ...cfg(), volume: Math.max(cfg().volume, 0.05) }, soundId);
    if (!spec) return;
    try {
      SU.playing = soundId; paintPlayButtons();
      const r = await e.play('preview', spec);
      if (r) setTimeout(() => { if (SU.playing === soundId) { SU.playing = null; paintPlayButtons(); } }, r.duration * 1000 + 200);
      else { SU.playing = null; paintPlayButtons(); }
    } catch (err) {
      SU.playing = null; paintPlayButtons();
      note('Abspielen fehlgeschlagen: ' + (err && err.message || err), true);
    }
  }
  function paintPlayButtons() {
    document.querySelectorAll('#sndModal [data-play]').forEach(b => {
      const on = b.getAttribute('data-play') === SU.playing;
      b.textContent = on ? '■' : '▶';
      b.classList.toggle('on', on);
    });
  }

  function note(text, bad) {
    const n = $('sndNote');
    if (!n) return;
    n.textContent = text || '';
    n.className = 'hint' + (bad ? ' err' : '');
    n.style.display = text ? '' : 'none';
  }

  async function call(channel, arg) {
    try {
      const st = await SU.api.invoke(channel, arg);
      SU.onState(st);
      render();
      return st;
    } catch (e) { note('Fehler: ' + (e && e.message || e), true); return null; }
  }

  // ---- Aufbau
  function build() {
    if ($('sndModal')) return;
    const modal = el('div', { id: 'sndModal', class: 'modal-back', style: 'display:none' },
      el('div', { class: 'modal' },
        el('div', { class: 'modal-head' },
          el('h3', {}, '🔊 Sounds'),
          el('div', { class: 'tabs' },
            el('button', { id: 'sndTabPlayers', onclick: () => setTab('players') }, 'Spieler'),
            el('button', { id: 'sndTabLib', onclick: () => setTab('lib') }, 'Sounds & Einstellungen'),
            el('button', { id: 'sndTabGen', onclick: () => setTab('gen') }, 'Allgemein')),
          el('span', { style: 'flex:1' }),
          el('button', { id: 'sndClose', onclick: close }, '✕')),
        el('div', { id: 'sndBody', class: 'modal-body' }),
        el('div', { style: 'padding:0 16px 12px' }, el('div', { id: 'sndNote', class: 'hint', style: 'display:none' }))));
    document.body.append(modal);
    modal.addEventListener('mousedown', e => { if (e.target === modal) close(); });
    // Drag & Drop von Audiodateien
    modal.addEventListener('dragover', e => e.preventDefault());
    modal.addEventListener('drop', e => {
      const files = [...((e.dataTransfer && e.dataTransfer.files) || [])].filter(f => EXT_RE.test(f.name) || (f.type || '').startsWith('audio/'));
      if (!files.length) return;
      e.preventDefault(); e.stopPropagation();
      importDropped(files);
    }, true);
  }

  function setTab(t) { SU.tab = t; render(); }
  function open() { build(); $('sndModal').style.display = 'flex'; note(''); render(); }
  function close() { if (SU.engine) SU.engine.stopAll(); SU.playing = null; const m = $('sndModal'); if (m) m.style.display = 'none'; }

  function soundSelect(value, onchange, { withDefault }) {
    const c = cfg();
    const sel = el('select', { onchange: e => onchange(e.target.value) });
    if (withDefault) sel.append(el('option', { value: '' }, c.defaultSound ? 'Standard (' + nameOf(c.defaultSound) + ')' : 'Standard (kein Sound)'));
    else sel.append(el('option', { value: '' }, 'Kein Sound'));
    if (withDefault) sel.append(el('option', { value: 'none' }, 'Kein Sound (für diesen Spieler)'));
    const g1 = el('optgroup', { label: 'Eingebaut' });
    for (const b of window.Sounds.BUILTIN) g1.append(el('option', { value: b.id }, b.name));
    sel.append(g1);
    if (c.custom.length) {
      const g2 = el('optgroup', { label: 'Eigene' });
      for (const x of c.custom) g2.append(el('option', { value: x.id }, x.name));
      sel.append(g2);
    }
    sel.value = value || '';
    if (sel.value !== (value || '')) sel.value = '';
    return sel;
  }
  function nameOf(id) {
    const all = allSounds().find(s => s.id === id);
    return all ? all.name : '?';
  }

  function render() {
    const body = $('sndBody');
    if (!body) return;
    const c = cfg();
    for (const [id, t] of [['sndTabPlayers', 'players'], ['sndTabLib', 'lib'], ['sndTabGen', 'gen']]) $(id).classList.toggle('on', SU.tab === t);
    const keepScroll = body.scrollTop;
    body.textContent = '';
    if (SU.tab === 'players') renderPlayers(body, c);
    else if (SU.tab === 'lib') renderLib(body, c);
    else renderGeneral(body, c);
    body.scrollTop = keepScroll;
    paintPlayButtons();
  }

  // ---- Tab: Spieler
  function renderPlayers(body, c) {
    const list = Object.entries(tracked()).map(([id, p]) => ({ id, ...p })).sort((a, b) => a.name.localeCompare(b.name, 'de'));
    body.append(el('div', { class: 'hint', style: 'margin:0 0 10px' },
      'Jeder verfolgte Spieler kann einen eigenen Sound bekommen. Der Sound startet, sobald sein Toast erscheint – so hörst du, wer gefallen ist, ohne zu lesen. Spieler ohne eigene Auswahl nutzen den Standard-Sound (Reiter „Allgemein“).'));
    if (!list.length) { body.append(el('div', { class: 'empty' }, 'Noch niemand verfolgt. Wähle zuerst im Hauptfenster Spieler aus.')); return; }
    body.append(el('div', { style: 'display:flex;gap:8px;margin-bottom:10px;flex-wrap:wrap' },
      el('button', { id: 'sndAuto', onclick: autoAssign, title: 'Verteilt verschiedene Sounds auf alle Spieler, die noch keinen eigenen haben' }, '🎲 Fehlende automatisch verteilen'),
      el('button', { id: 'sndClearAssign', onclick: clearAssign }, 'Alle Zuordnungen löschen')));
    for (const p of list) {
      const cur = c.players[p.id] || '';
      const effective = cur === 'none' ? null : (cur || c.defaultSound);
      body.append(el('div', { class: 'imp-row', 'data-player': p.id },
        el('span', { class: 'fac', style: 'background:' + (FACTION[p.faction] || '#888') }),
        el('span', { style: 'flex:1;font-weight:600;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap' }, p.name),
        soundSelect(cur, v => call('sound:set-player', { id: p.id, sound: v || null }), { withDefault: true }),
        el('button', { 'data-play': effective || '', disabled: !effective, title: 'Vorhören', onclick: () => effective && preview(effective) }, '▶'),
        el('button', { title: 'Testtoast für diesen Spieler mit seinem Sound auf dem Overlay', onclick: () => SU.api.invoke('toast:test-player', p.id) }, 'Toast + Sound')));
    }
  }

  async function autoAssign() {
    const c = cfg();
    const pool = allSounds().map(s => s.id);
    // ruhige Reihenfolge: zuerst deutlich unterscheidbare Sounds
    const pref = ['b:alarm', 'b:gong', 'b:ping2', 'b:sirene', 'b:drop', 'b:glocke', 'b:laser', 'b:hupe', 'b:retrodown', 'b:sonar', 'b:ping3', 'b:trommel', 'b:wuup', 'b:retroup', 'b:klack', 'b:beep'];
    const order = [...pref.filter(i => pool.includes(i)), ...pool.filter(i => !pref.includes(i))];
    const used = new Set(Object.values(c.players));
    let i = 0, last = null;
    for (const id of Object.keys(tracked())) {
      if (c.players[id]) continue;
      let pick = order.find(s => !used.has(s));
      if (!pick) pick = order[i++ % order.length];
      used.add(pick);
      last = await SU.api.invoke('sound:set-player', { id, sound: pick });
    }
    if (last) { SU.onState(last); render(); }
  }
  async function clearAssign() {
    let last = null;
    for (const id of Object.keys(cfg().players)) last = await SU.api.invoke('sound:set-player', { id, sound: null });
    if (last) { SU.onState(last); render(); }
  }

  // ---- Tab: Sounds & Einstellungen
  function numInput(value, min, max, step, onchange, width) {
    return el('input', { type: 'number', min, max, step, value, style: 'width:' + (width || 64) + 'px', onchange: e => onchange(e.target.value) });
  }

  function renderLib(body, c) {
    body.append(el('div', { style: 'display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:10px' },
      el('button', { id: 'sndAdd', class: 'primary', onclick: addFiles }, '+ Eigene Sounds hinzufügen'),
      el('span', { class: 'hint', style: 'margin:0' }, 'mp3, wav, ogg, m4a, flac (max. 15 MB) – oder Dateien einfach in dieses Fenster ziehen.')));
    body.append(el('div', { class: 'hint', style: 'margin:0 0 8px' },
      'Länge = maximale Abspieldauer pro Wiederholung (0 = ganzer Sound; längere Sounds werden weich ausgeblendet, kürzere nicht gestreckt). Pause = Abstand zwischen den Wiederholungen.'));
    const head = el('div', { class: 'snd-row snd-head' },
      el('span', {}, ''), el('span', {}, 'Name'), el('span', {}, 'Lautstärke'), el('span', {}, 'Länge (s)'), el('span', {}, 'Wiederh.'), el('span', {}, 'Pause (ms)'), el('span', {}, ''));
    body.append(head);
    for (const s of allSounds()) {
      const st = window.Sounds.settingsOf(c, s.id);
      const customized = !!(c.settings[s.id] && Object.keys(c.settings[s.id]).length);
      const set = (key, value) => call('sound:set-setting', { sound: s.id, key, value });
      const vol = el('input', { type: 'range', min: 0, max: 200, step: 5, value: Math.round(st.volume * 100), style: 'width:100%' });
      const volLbl = el('span', { class: 'tag', style: 'width:38px;text-align:right' }, Math.round(st.volume * 100) + '%');
      vol.addEventListener('input', () => { volLbl.textContent = vol.value + '%'; });
      vol.addEventListener('change', () => set('volume', vol.value / 100));
      const natural = s.custom ? SU.durations[s.id] : window.Sounds.naturalDuration(window.Sounds.builtinById(s.id));
      const nameCell = s.custom
        ? el('input', { type: 'text', value: s.name, style: 'width:100%', onchange: e => call('sound:rename', { id: s.id, name: e.target.value }) })
        : el('span', { style: 'font-weight:600' }, s.name);
      const natLbl = el('span', { class: 'tag', 'data-nat': s.id }, natural ? 'ganz: ' + natural.toFixed(1) + ' s' : '');
      body.append(el('div', { class: 'snd-row', 'data-sound': s.id },
        el('button', { 'data-play': s.id, title: 'Vorhören (mit diesen Einstellungen)', onclick: () => preview(s.id) }, '▶'),
        el('div', { style: 'min-width:0;display:flex;flex-direction:column' }, nameCell, natLbl),
        el('div', { style: 'display:flex;align-items:center;gap:6px' }, vol, volLbl),
        numInput(st.seconds, 0, 30, 0.1, v => set('seconds', v)),
        numInput(st.repeats, 1, 20, 1, v => set('repeats', v), 52),
        numInput(st.gapMs, 0, 5000, 50, v => set('gapMs', v), 70),
        el('div', { style: 'display:flex;gap:4px' },
          el('button', { title: 'Einstellungen zurücksetzen', disabled: !customized, onclick: () => call('sound:reset-setting', s.id) }, '⟲'),
          s.custom ? el('button', { title: 'Sound löschen', onclick: () => removeSound(s) }, '🗑') : null)));
      if (s.custom && !SU.durations[s.id]) {
        engine().loadBuffer(s.id).then(b => { SU.durations[s.id] = b.duration; const n = document.querySelector('[data-nat="' + s.id + '"]'); if (n) n.textContent = 'ganz: ' + b.duration.toFixed(1) + ' s'; })
          .catch(() => { const n = document.querySelector('[data-nat="' + s.id + '"]'); if (n) n.textContent = 'nicht lesbar'; });
      }
    }
  }

  async function removeSound(s) {
    if (SU.playing === s.id) { engine().stop('preview'); SU.playing = null; }
    engine().forget(s.id);
    delete SU.durations[s.id];
    await call('sound:remove', s.id);
  }

  // Nach dem Import prüfen, ob sich die Datei überhaupt dekodieren lässt – sonst wieder entfernen
  async function verify(added, errors) {
    for (const a of added) {
      try {
        const b = await engine().loadBuffer(a.id);
        SU.durations[a.id] = b.duration;
        if (b.duration > 600) throw new Error('länger als 10 Minuten');
      } catch (e) {
        errors.push(`${a.name}: kann nicht abgespielt werden (${(e && e.message) || 'Format?'})`);
        engine().forget(a.id);
        const st = await SU.api.invoke('sound:remove', a.id);
        SU.onState(st);
      }
    }
  }

  async function finishImport(r) {
    SU.onState(r.state);
    const errors = [...r.errors];
    await verify(r.added, errors);
    SU.tab = 'lib';
    render();
    const ok = r.added.length - (errors.length - r.errors.length);
    note((ok ? ok + ' Sound(s) hinzugefügt. ' : '') + errors.join(' · '), !!errors.length && !ok);
  }

  async function addFiles() {
    try { await finishImport(await SU.api.invoke('sound:import')); }
    catch (e) { note('Import fehlgeschlagen: ' + (e && e.message || e), true); }
  }

  async function importDropped(files) {
    const payload = [], errors = [];
    for (const f of files) {
      if (f.size > MAX_BYTES) { errors.push(f.name + ': größer als 15 MB'); continue; }
      payload.push({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) });
    }
    try {
      const r = payload.length ? await SU.api.invoke('sound:import-data', payload) : { added: [], errors: [], state: null };
      if (r.state) { r.errors = [...errors, ...r.errors]; await finishImport(r); }
      else note(errors.join(' · '), true);
    } catch (e) { note('Import fehlgeschlagen: ' + (e && e.message || e), true); }
  }

  // ---- Tab: Allgemein
  function renderGeneral(body, c) {
    const row = (label, ctrl, hint) => el('div', { style: 'margin-bottom:14px' },
      el('div', { class: 'formrow', style: 'margin-bottom:2px' }, el('label', { style: 'width:190px' }, label), ctrl),
      hint ? el('div', { class: 'hint', style: 'margin:0 0 0 118px' }, hint) : null);
    const enabled = el('input', { type: 'checkbox', id: 'sndEnabled', checked: c.enabled, onchange: e => call('sound:set-general', { enabled: e.target.checked }) });
    const vol = el('input', { type: 'range', id: 'sndMaster', min: 0, max: 100, step: 1, value: Math.round(c.volume * 100), style: 'flex:1' });
    const volLbl = el('span', { class: 'tag', style: 'width:38px' }, Math.round(c.volume * 100) + '%');
    vol.addEventListener('input', () => { volLbl.textContent = vol.value + '%'; });
    vol.addEventListener('change', () => call('sound:set-general', { volume: vol.value / 100 }));
    body.append(
      row('Sounds aktiv', el('label', { class: 'check' }, enabled, 'Sounds abspielen, wenn ein Toast erscheint')),
      row('Gesamtlautstärke', el('div', { style: 'display:flex;flex:1;gap:8px;align-items:center' }, vol, volLbl),
        'Wirkt zusätzlich zur Lautstärke des einzelnen Sounds.'),
      row('Standard-Sound', soundSelect(c.defaultSound, v => call('sound:set-general', { defaultSound: v || null }), { withDefault: false }),
        'Für alle Spieler ohne eigene Auswahl. „Kein Sound“ = nur Spieler mit eigenem Sound machen Geräusche.'),
      row('Bei „lebt wieder“ stoppen', el('label', { class: 'check' },
        el('input', { type: 'checkbox', id: 'sndStop', checked: c.stopOnAlive, onchange: e => call('sound:set-general', { stopOnAlive: e.target.checked }) }), 'Laufenden Sound abbrechen, sobald der Spieler wieder lebt')),
      row('Max. gleichzeitig', numInput(c.maxParallel, 1, 16, 1, v => call('sound:set-general', { maxParallel: v }), 64),
        'Sterben viele gleichzeitig, werden die ältesten Sounds zuerst beendet.'),
      row('Auch in OBS', el('label', { class: 'check' },
        el('input', { type: 'checkbox', id: 'sndObs', checked: c.obs, onchange: e => call('sound:set-general', { obs: e.target.checked }) }), 'Sounds auch in der OBS-Browserquelle abspielen'),
        'Standard aus: Die Sounds laufen im Overlay auf deinem PC. In OBS wären sie sonst im Stream zu hören (Browserquelle: „Audio über OBS steuern“).'),
      el('div', { style: 'margin-top:6px' }, el('button', { id: 'sndTest', onclick: () => SU.api.invoke('toast:test', 'medic') }, 'Testtoast (Medic) mit Standard-Sound')));
  }

  function init({ api, getS, onState }) {
    SU.api = api; SU.getS = getS; SU.onState = onState;
    const btn = $('btnSounds');
    if (btn) btn.onclick = open;
    api.on('tracked', () => setTimeout(() => { const m = $('sndModal'); if (m && m.style.display !== 'none') render(); }, 0));
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('sndModal') && $('sndModal').style.display !== 'none') close(); });
  }

  window.SoundUI = { init, open, close, _state: SU };
})();
