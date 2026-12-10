// Einstellungen für das Crosshair (Zielfadenkreuz in der Bildschirmmitte).
(function () {
  'use strict';
  const X = { api: null, cfg: null, shapes: [] };
  const $ = id => document.getElementById(id);
  const SWATCHES = ['#00ff66', '#ff2d2d', '#ffe600', '#00e5ff', '#ffffff', '#ff7a00', '#d400ff', '#000000'];
  const BGS = [['Dunkel', '#1b2330'], ['Hell', '#cfd8e3'], ['Grün', '#3d5a3a'], ['Himmel', '#6d93b8']];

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
  // Regler + Zahlenfeld, die einander spiegeln
  function slider(id, label, min, max, step, unit) {
    return el('div', { class: 'formrow' }, el('label', {}, label),
      el('input', { type: 'range', id: id + 'R', min, max, step, oninput: e => { $(id).value = e.target.value; push(id); } }),
      el('input', { type: 'number', id, min, max, step, style: 'width:70px;flex:none', onchange: e => { $(id + 'R').value = e.target.value; push(id); } }),
      el('span', { class: 'hint', style: 'margin:0' }, unit || ''));
  }

  function preview(canvas, c, size) {
    const k = window.devicePixelRatio || 1, x = canvas.getContext('2d');
    canvas.width = Math.round(size * k); canvas.height = Math.round(size * k);
    x.setTransform(k, 0, 0, k, 0, 0); x.clearRect(0, 0, size, size);
    Crosshair.draw(x, c, size / 2, size / 2);
  }

  function build() {
    if ($('xhModal')) return;
    const modal = el('div', { id: 'xhModal', class: 'modal-back', style: 'display:none' },
      el('div', { class: 'modal small', style: 'width:min(760px,96vw)' },
        el('div', { class: 'modal-head' }, el('h3', {}, '➕ Crosshair'), el('span', { style: 'flex:1' }), el('button', { onclick: close }, '✕')),
        el('div', { class: 'modal-body' },
          el('div', { class: 'banner', style: 'margin-bottom:12px' }, 'Ein Fadenkreuz genau in der Bildschirmmitte, über dem Spiel und durchklickbar. Es liegt auf dem Bildschirm, den du im Tool unter „Toast-Anzeige → Monitor“ gewählt hast (Standard: Hauptbildschirm). Das Spiel muss im Fenster- oder randlosen Modus laufen (nicht exklusives Vollbild).'),
          el('label', { class: 'check', style: 'margin-bottom:10px' }, el('input', { type: 'checkbox', id: 'xhEnable', onchange: e => set({ enabled: e.target.checked }) }), el('b', {}, 'Crosshair anzeigen')),
          el('div', { class: 'formrow' }, el('label', {}, 'Form'), el('div', { id: 'xhShapes', style: 'display:flex;flex-wrap:wrap;gap:6px;flex:1' })),
          el('div', { class: 'formrow' }, el('label', {}, 'Farbe'),
            el('input', { type: 'color', id: 'xhColor', style: 'flex:none;width:46px;padding:0', oninput: e => set({ color: e.target.value }) }),
            el('div', { id: 'xhSwatches', style: 'display:flex;gap:5px' })),
          slider('xhSize', 'Größe', 4, 120, 1, 'px'),
          slider('xhThick', 'Strichstärke', 1, 8, 1, 'px'),
          slider('xhGap', 'Lücke in der Mitte', 0, 40, 1, 'px (bei Kreuz, T, Diagonalkreuz)'),
          slider('xhOpa', 'Deckkraft', 0.1, 1, 0.05, ''),
          el('div', { class: 'formrow' }, el('label', {}, 'Rand'), el('label', { class: 'check', style: 'white-space:nowrap' }, el('input', { type: 'checkbox', id: 'xhOutline', style: 'flex:none', onchange: e => set({ outline: e.target.checked }) }), 'schwarzer Rand (besser sichtbar)')),
          el('div', { class: 'formrow' }, el('label', {}, 'Versatz (px)'),
            el('input', { type: 'number', id: 'xhDx', min: -200, max: 200, step: 1, style: 'width:70px;flex:none', onchange: () => setOff() }), el('span', { class: 'hint', style: 'margin:0' }, 'rechts'),
            el('input', { type: 'number', id: 'xhDy', min: -200, max: 200, step: 1, style: 'width:70px;flex:none', onchange: () => setOff() }), el('span', { class: 'hint', style: 'margin:0' }, 'runter'),
            el('button', { onclick: () => set({ dx: 0, dy: 0 }), title: 'Genau in die Bildschirmmitte' }, 'Zentrieren')),
          el('div', { class: 'formrow' }, el('label', {}, 'Vorschau'), el('canvas', { id: 'xhPrev', style: 'border:1px solid var(--line);border-radius:6px;width:160px;height:160px' }),
            el('div', { id: 'xhBgs', style: 'display:flex;flex-direction:column;gap:5px' })),
          el('div', { class: 'hint' }, 'Hinweis: Das Crosshair kommt zusätzlich zu dem des Spiels. Ob sich das Spiel-eigene ausblenden lässt, weiß ich nicht; ein sehr kleines Fadenkreuz des Spiels lässt sich so aber überdecken. Ob der Anti-Cheat des Spiels Overlay-Fenster toleriert, kann das Tool nicht garantieren.'))));
    document.body.append(modal);
    modal.addEventListener('mousedown', e => { if (e.target === modal) close(); });
    const sw = $('xhSwatches');
    for (const c of SWATCHES) sw.append(el('button', { title: c, style: `width:22px;height:22px;padding:0;border-radius:50%;border:1px solid #888;background:${c}`, onclick: () => set({ color: c }) }));
    const bg = $('xhBgs');
    for (const [n, col] of BGS) bg.append(el('button', { onclick: () => { $('xhPrev').style.background = col; } }, n));
    $('xhPrev').style.background = BGS[0][1];
  }

  function push(id) {
    const v = Number($(id).value);
    const map = { xhSize: 'size', xhThick: 'thickness', xhGap: 'gap', xhOpa: 'opacity' };
    if (Number.isFinite(v)) set({ [map[id]]: v });
  }
  function setOff() { set({ dx: Number($('xhDx').value), dy: Number($('xhDy').value) }); }

  async function set(patch) {
    try { const r = await X.api.invoke('crosshair:set', patch); X.cfg = r.config; render(); } catch (e) { /* Fenster zu */ }
  }

  function render() {
    const c = X.cfg; if (!c || !$('xhModal')) return;
    $('xhEnable').checked = c.enabled;
    $('xhColor').value = c.color;
    $('xhOutline').checked = c.outline;
    const sv = (id, v) => { const a = $(id), b = $(id + 'R'); if (a && document.activeElement !== a) a.value = v; if (b) b.value = v; };
    sv('xhSize', c.size); sv('xhThick', c.thickness); sv('xhGap', c.gap); sv('xhOpa', c.opacity);
    for (const [id, v] of [['xhDx', c.dx], ['xhDy', c.dy]]) { const i = $(id); if (document.activeElement !== i) i.value = v; }
    const box = $('xhShapes'); box.textContent = '';
    for (const s of X.shapes) {
      const cv = el('canvas', { style: 'width:44px;height:44px;background:#1b2330;border-radius:4px' });
      preview(cv, { ...c, shape: s.id, size: Math.min(c.size, 40), enabled: true }, 44);
      box.append(el('button', { title: s.name, class: s.id === c.shape ? 'primary' : '', style: 'padding:3px;display:flex;flex-direction:column;align-items:center;gap:2px;font-size:10px', onclick: () => set({ shape: s.id }) }, cv, s.name));
    }
    preview($('xhPrev'), c, 160);
  }

  async function open() {
    build();
    $('xhModal').style.display = 'flex';
    try { const r = await X.api.invoke('crosshair:get'); X.cfg = r.config; X.shapes = r.shapes; } catch (_) { return; }
    render();
  }
  function close() { const m = $('xhModal'); if (m) m.style.display = 'none'; }

  function init({ api }) {
    X.api = api;
    const b = $('btnCrosshair'); if (b) b.onclick = open;
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('xhModal') && $('xhModal').style.display !== 'none') close(); });
  }
  window.CrosshairUI = { init, open, close, _state: X };
})();
