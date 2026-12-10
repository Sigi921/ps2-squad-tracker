// Einstellungen für den Squad-Radar (Minimap per Bilderkennung).
(function () {
  'use strict';

  const V = { api: null, cfg: null, info: null, sources: [], debug: false };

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
  const $ = id => document.getElementById(id);
  const num = (id, min, max, step, w, onchange, title) => el('input', { type: 'number', id, min, max, step, title, style: `width:${w || 80}px;flex:none`, onchange });

  function rectRow(label, key) {
    const f = k => num(`vis_${key}_${k}`, 0, 100, 0.1, 74, () => setRect(key));
    return el('div', { class: 'formrow' }, el('label', {}, label), f('x'), el('span', { class: 'hint', style: 'margin:0' }, 'x'), f('y'), el('span', { class: 'hint', style: 'margin:0' }, 'y'), f('w'), el('span', { class: 'hint', style: 'margin:0' }, 'breit'), f('h'), el('span', { class: 'hint', style: 'margin:0' }, 'hoch (alles in % des Bildes)'));
  }

  function build() {
    if ($('visModal')) return;
    const row = (label, ...ctl) => el('div', { class: 'formrow' }, el('label', {}, label), ...ctl);
    const modal = el('div', { id: 'visModal', class: 'modal-back', style: 'display:none' },
      el('div', { class: 'modal small', style: 'width:min(820px,96vw)' },
        el('div', { class: 'modal-head' }, el('h3', {}, '🎯 Squad-Radar'), el('span', { style: 'flex:1' }), el('button', { id: 'visClose', onclick: close }, '✕')),
        el('div', { class: 'modal-body' },
          el('div', { class: 'banner', style: 'margin-bottom:12px' },
            'Das Tool liest die Minimap im Spiel (wie OBS): Jeder Squad-Spieler hat dort eine grüne Blase mit seiner Nummer. Daraus berechnet das Tool Richtung und Entfernung zu dir. Die Namen kommen aus der Squad-Liste unten links (Nummer → Name). Das Ergebnis erscheint in einem Panel direkt über der Minimap. PlanetSide 2 muss im Fenster- oder randlosen Modus laufen (nicht exklusives Vollbild).'),
          el('label', { class: 'check', style: 'margin-bottom:10px' }, el('input', { type: 'checkbox', id: 'visEnable', onchange: e => set({ enabled: e.target.checked }) }), el('b', {}, 'Erkennung aktiv')),
          row('Aufnahmequelle', el('select', { id: 'visSource', onchange: onSource }), el('button', { id: 'visReload', onclick: loadSources, title: 'Liste neu laden' }, '⟳')),
          el('div', { class: 'formrow' }, el('label', {}), el('img', { id: 'visThumb', alt: '', style: 'max-width:240px;border:1px solid var(--line);border-radius:6px;display:none' })),
          row('Karte', el('label', { class: 'check' }, el('input', { type: 'checkbox', id: 'visRot', onchange: e => set({ rotates: e.target.checked }) }), 'Karte dreht sich mit mir (nur ankreuzen, wenn das im Spiel so eingestellt ist)'),
            el('span', { class: 'hint', style: 'margin:0 0 0 8px' }, 'Aus (Standard): Karte fest nach Norden; die Pfeile rechnen deinen Blick aus der Kompassleiste ein')),
          row('Blickrichtung', el('select', { id: 'visHead' }, ...[['0', 'Norden (N)'], ['45', 'Nordosten (NO)'], ['90', 'Osten (O)'], ['135', 'Südosten (SO)'], ['180', 'Süden (S)'], ['225', 'Südwesten (SW)'], ['270', 'Westen (W)'], ['315', 'Nordwesten (NW)']].map(([v, t]) => el('option', { value: v }, t))),
            el('button', { id: 'visHeadSet', onclick: setHeading, title: 'Schau im Spiel ungefähr (±20°) in die gewählte Richtung und klicke hier' }, 'Ich schaue gerade dorthin'),
            el('span', { id: 'visHeadNow', class: 'hint', style: 'margin:0 0 0 8px' })),
          row('Kartenbreite (m)', num('visMeters', 20, 5000, 10, 90, e => set({ mapMeters: Number(e.target.value) })),
            el('span', { class: 'hint', style: 'margin:0' }, 'so viele Meter zeigt die Karte von links nach rechts bei deinem aktuellen Zoom. Am einfachsten eichen (unten); nach jedem Zoomwechsel neu eichen.')),
          row('Eichen', num('visCalM', 1, 3000, 1, 80, null, 'Echte Entfernung in Metern'), el('span', { class: 'hint', style: 'margin:0' }, 'm'),
            el('button', { id: 'visCal', onclick: calibrate, title: 'Nimmt den nächsten Squad-Spieler, dessen Nummer gerade auf der Karte gelesen wird' }, 'Auf nächsten Squad-Spieler eichen'),
            el('span', { class: 'hint', style: 'margin:0' }, 'Stell dich zu einem Squad-Spieler, schätze die echte Entfernung (z. B. 10 m), trag sie ein und klick.')),
          row('Panel', el('button', { id: 'visMove', onclick: toggleMove, title: 'Entsperrt das Panel, damit du es mit der Maus ziehen kannst (geht auch direkt im Spiel über das Schloss im Panel)' }, '🔓 Entsperren'),
            el('button', { id: 'visMoveReset', onclick: () => V.api.invoke('vision:panelmove', { reset: true }).then(r => { V.cfg = r.config; V.info = r.info; render(); }) }, 'Standardplatz'),
            el('label', { class: 'check', style: 'margin-left:10px' }, el('input', { type: 'checkbox', id: 'visCap', onchange: e => set({ panelCapture: e.target.checked }) }), 'in Screenshots sichtbar (Win+Shift+S)'),
            el('span', { id: 'visMoveHint', class: 'hint', style: 'margin:0 0 0 8px' })),
          row('Position behalten (s)', num('visLost', 3, 300, 1, 80, e => set({ lostSec: Number(e.target.value) })),
            el('span', { class: 'hint', style: 'margin:0' }, 'so lange bleibt die letzte Richtung stehen, wenn jemand von der Karte verschwindet')),
          row('Meine Nummer', num('visSelf', 0, 12, 1, 70, e => set({ selfNum: Number(e.target.value) })),
            el('span', { class: 'hint', style: 'margin:0' }, '0 = automatisch über deinen Charakternamen; sonst deine Nummer in der Squad-Liste (wird nicht angezeigt)')),
          el('details', { style: 'margin:8px 0' }, el('summary', { style: 'cursor:pointer' }, 'Bereiche und Panel-Position (nur bei anderer Auflösung/HUD nötig)'),
            rectRow('Minimap', 'map'), rectRow('Squad-Liste', 'list'),
            row('Panel-Versatz (px)', num('visDx', -4000, 4000, 1, 80, () => setOff()), el('span', { class: 'hint', style: 'margin:0' }, 'rechts'), num('visDy', -4000, 4000, 1, 80, () => setOff()), el('span', { class: 'hint', style: 'margin:0' }, 'runter')),
            el('div', { class: 'hint' }, 'Die Vorschau unten zeigt den ausgeschnittenen Kartenbereich. Er sollte genau die Karte ohne die Kompassleiste oben umfassen; dein Mittelpunkt (weißes Kreuz) muss in der Mitte liegen.')),
          el('div', { id: 'visStatus', class: 'hint', style: 'margin:10px 0' }),
          el('div', { class: 'toolbar' },
            el('label', { class: 'check' }, el('input', { type: 'checkbox', id: 'visDebug', onchange: e => setDebug(e.target.checked) }), 'Live-Vorschau (Karte mit Markierungen)'),
            el('button', { id: 'visSnap', onclick: snap, title: 'Speichert das aktuelle Spielbild samt Erkennungsergebnis als Dateien, z. B. zum Schicken an Claude' }, '📸 Testbild speichern'),
            el('button', { id: 'visClear', onclick: () => V.api.invoke('vision:clear') }, 'Zurücksetzen')),
          el('div', { id: 'visNote', class: 'hint', style: 'display:none' }),
          el('img', { id: 'visPrev', alt: '', style: 'display:none;width:min(100%,520px);image-rendering:pixelated;border:1px solid var(--line);border-radius:6px;margin-top:8px' }),
          el('div', { id: 'visItems', class: 'hint' }))));
    document.body.append(modal);
    modal.addEventListener('mousedown', e => { if (e.target === modal) close(); });
  }

  function note(t, bad) { const n = $('visNote'); if (!n) return; n.textContent = t || ''; n.className = 'hint' + (bad ? ' err' : ''); n.style.display = t ? '' : 'none'; }

  async function set(patch) {
    try { const r = await V.api.invoke('vision:set', patch); V.cfg = r.config; V.info = r.info; render(); }
    catch (e) { note('Fehler: ' + e.message, true); }
  }
  function setRect(key) {
    const g = k => Number($(`vis_${key}_${k}`).value) / 100;
    set({ [key]: { x: g('x'), y: g('y'), w: g('w'), h: g('h') } });
  }
  async function setHeading() {
    const deg = Number($('visHead').value);
    try { const r = await V.api.invoke('vision:compass', { anchor: deg }); V.info = r.info; panelUi(); } catch (e) { note('Fehler: ' + e.message, true); }
  }
  function panelUi() {
    const cm = (V.info && V.info.compass) || {};
    if ($('visHeadNow')) $('visHeadNow').textContent = cm.known ? `Aktuell: ${cm.name} ${Math.round(cm.deg)}° (${cm.how === 'W' ? 'am W erkannt' : cm.how === 'hand' ? 'von Hand gesetzt' : cm.how || '?'}) – stimmt das mit der Kompassleiste im Spiel überein? Sonst hier neu setzen.` : 'Noch unbekannt: einmal nach Westen drehen (das W wird erkannt) oder hier von Hand setzen.';
    const pn = (V.info && V.info.panel) || {};
    if (!$('visMove')) return;
    $('visMove').textContent = pn.move ? '🔒 Sperren' : '🔓 Entsperren';
    $('visMoveHint').textContent = pn.move ? 'Entsperrt: im Spiel das Panel mit gedrückter Maustaste ziehen, danach Schloss klicken.' : 'Im Spiel: Schloss links oben im Panel klicken, dann ziehen. (Zusätzlich Strg+Alt+M' + (pn.shortcut === false ? ', hier nicht verfügbar' : '') + ')';
    for (const [id, v] of [['visDx', pn.dx], ['visDy', pn.dy]]) { const i = $(id); if (i && v != null && document.activeElement !== i) i.value = v; }
  }
  async function toggleMove() {
    const on = !(V.info && V.info.panel && V.info.panel.move);
    try { const r = await V.api.invoke('vision:panelmove', { move: on }); V.cfg = r.config; V.info = r.info; render(); }
    catch (e) { note('Fehler: ' + e.message, true); }
  }
  function setOff() { set({ panelDx: Number($('visDx').value), panelDy: Number($('visDy').value) }); }

  async function loadSources() {
    try { V.sources = await V.api.invoke('vision:sources'); } catch (e) { note('Quellen nicht lesbar: ' + e.message, true); }
    render();
  }

  function onSource(e) {
    const s = V.sources.find(x => x.id === e.target.value);
    if (s) set({ sourceId: s.id, sourceName: s.screen ? '' : s.name });
  }

  async function setDebug(on) {
    V.debug = on;
    await V.api.invoke('vision:debug', on);
    if (!on) { $('visPrev').style.display = 'none'; $('visItems').textContent = ''; }
  }

  async function calibrate() {
    const m = Number($('visCalM').value);
    note('Eiche …');
    try {
      const r = await V.api.invoke('vision:calibrate', { meters: m });
      if (r && r.config) { V.cfg = r.config; V.info = r.info; render(); }
      note(r && r.ok ? `Geeicht mit Spieler Nr. ${r.num} (${r.px} Pixel von der Mitte = ${m} m): Karte ist jetzt ${r.mapMeters} m breit.` : 'Nicht möglich: ' + ((r && r.error) || '?'), !(r && r.ok));
    } catch (e) { note('Fehler: ' + e.message, true); }
  }

  async function snap() {
    note('Speichere …');
    const r = await V.api.invoke('vision:snapshot');
    note(r && r.ok ? 'Gespeichert: ' + r.file + ' (zusammen mit einer .json-Datei). Schick mir gern das Bild.' : 'Nicht möglich: ' + ((r && r.error) || '?'), !(r && r.ok));
  }

  function statusText() {
    const i = V.info;
    if (!i) return '';
    if (!V.cfg.enabled) return 'Aus.';
    if (i.error) return '⚠ ' + i.error;
    if (!i.running) return 'Starte Aufnahme …';
    const r = i.radar || {};
    return `Läuft: ${i.source || '?'} (${i.frame || '?'}, ${i.how || '?'}) · Squad-Liste: ${r.list || 0} Spieler${r.listAgeSec != null ? ` (vor ${r.listAgeSec} s gelesen)` : ' (noch nicht gelesen)'}`
      + ` · Karte: ${r.members == null ? '–' : r.members} Nummern gelesen, ${r.unknown == null ? '–' : r.unknown} unklar${r.mapMs != null ? ` (${r.mapMs} ms)` : ''} · Drehung: ${r.turnOk ? 'wird gelesen' : 'nicht lesbar (Kompassleiste über der Karte?)'}${r.hues && r.hues.length ? ` · Farbton der Namen: ${r.hues.join(', ')}°` : ''} · ${i.names} Namen zum Abgleich`;
  }

  function render() {
    if (!V.cfg || !$('visModal')) return;
    const c = V.cfg;
    $('visEnable').checked = !!c.enabled;
    $('visRot').checked = !!c.rotates;
    $('visCap').checked = c.panelCapture !== false || !!((V.info && V.info.panel) || {}).captureLocked;
    $('visCap').disabled = !!((V.info && V.info.panel) || {}).captureLocked;
    $('visCap').title = $('visCap').disabled ? 'Unter Linux ist das Panel immer in Aufnahmen sichtbar' : '';
    panelUi();
    // Felder, in denen gerade getippt wird, nicht überschreiben
    const setVal = (id, v) => { const i = $(id); if (i && document.activeElement !== i) i.value = v; };
    setVal('visMeters', c.mapMeters); setVal('visLost', c.lostSec); setVal('visSelf', c.selfNum); setVal('visDx', c.panelDx); setVal('visDy', c.panelDy);
    for (const key of ['map', 'list']) for (const k of ['x', 'y', 'w', 'h']) { const inp = $(`vis_${key}_${k}`); if (inp && document.activeElement !== inp) inp.value = +(c[key][k] * 100).toFixed(2); }
    const sel = $('visSource');
    sel.textContent = '';
    for (const s of V.sources) sel.append(el('option', { value: s.id }, (s.screen ? '🖥 ' : '🗔 ') + s.name));
    const cur = V.sources.find(s => s.id === c.sourceId) || V.sources.find(s => !s.screen && c.sourceName && s.name.toLowerCase().includes(c.sourceName.toLowerCase()));
    if (cur) sel.value = cur.id;
    else if (c.sourceName) sel.append(el('option', { value: '' }, `„${c.sourceName}“ (Fenster nicht gefunden)`)), sel.value = '';
    const th = $('visThumb');
    if (cur && cur.thumb) { th.src = cur.thumb; th.style.display = ''; } else th.style.display = 'none';
    $('visStatus').textContent = statusText();
    $('visStatus').className = 'hint' + (V.info && V.info.error ? ' err' : '');
  }

  async function open() {
    build();
    $('visModal').style.display = 'flex';
    note('');
    try { const r = await V.api.invoke('vision:get'); V.cfg = r.config; V.info = r.info; } catch (e) { note('Fehler: ' + e.message, true); }
    render();
    await loadSources();
  }
  function close() {
    const m = $('visModal'); if (m) m.style.display = 'none';
    if (V.debug) { V.debug = false; $('visDebug').checked = false; V.api.invoke('vision:debug', false); }
  }
  const isOpen = () => $('visModal') && $('visModal').style.display !== 'none';

  function init({ api }) {
    V.api = api;
    const btn = $('btnVision'); if (btn) btn.onclick = open;
    api.on('vision:info', i => { V.info = i; if (isOpen()) { panelUi(); $('visStatus').textContent = statusText(); $('visStatus').className = 'hint' + (i && i.error ? ' err' : ''); } });
    api.on('vision:preview', p => {
      if (!isOpen() || !V.debug || !p) return;
      const img = $('visPrev'); img.src = p.thumb; img.style.display = '';
      const nums = (p.members || []).map(m => `${m.num} (${Math.round(m.score * 100)} %)`).join(', ') || 'keine';
      $('visItems').textContent = `Gelesene Nummern: ${nums} · unklar: ${p.unknown} · ${p.ms} ms · Drehung gesamt ${p.turn}° (Sicherheit ${Math.round((p.turnConf || 0) * 100)} %). Squad-Liste (OCR): ` + ((p.list || []).length ? (p.list || []).map(l => `„${l}“`).join(' · ') : '–');
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && isOpen()) close(); });
  }

  window.VisionUI = { init, open, close, _state: V };
})();
