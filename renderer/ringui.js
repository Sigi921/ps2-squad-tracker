// Einstellungen für den Pfeilring um das Fadenkreuz.
(function () {
  'use strict';
  const R = { api: null, cfg: null, list: [], running: false, timer: null };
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
  function slider(id, key, label, min, max, step, unit) {
    const go = v => { const n = Number(v); if (Number.isFinite(n)) set({ [key]: n }); };
    return el('div', { class: 'formrow' }, el('label', {}, label),
      el('input', { type: 'range', id: id + 'R', min, max, step, oninput: e => { $(id).value = e.target.value; go(e.target.value); } }),
      el('input', { type: 'number', id, min, max, step, style: 'width:70px;flex:none', onchange: e => { $(id + 'R').value = e.target.value; go(e.target.value); } }),
      el('span', { class: 'hint', style: 'margin:0' }, unit || ''));
  }
  const radio = (name, value, text, on) => el('label', { class: 'check', style: 'white-space:nowrap;margin-right:12px' }, el('input', { type: 'radio', name, value, style: 'flex:none', onchange: () => on(value) }), text);

  function build() {
    if ($('ringModal')) return;
    const modal = el('div', { id: 'ringModal', class: 'modal-back', style: 'display:none' },
      el('div', { class: 'modal small', style: 'width:min(780px,96vw)' },
        el('div', { class: 'modal-head' }, el('h3', {}, '🧭 Pfeile ums Fadenkreuz'), el('span', { style: 'flex:1' }), el('button', { onclick: close }, '✕')),
        el('div', { class: 'modal-body' },
          el('div', { class: 'banner', style: 'margin-bottom:12px' }, 'Rund um das Fadenkreuz (360°) zeigt je ein Pfeil, wo dein Squad-Spieler steht: oben = vor dir, rechts = rechts von dir, unten = hinter dir. Das braucht die laufende Squad-Radar-Erkennung (🎯 Squad-Radar) und eine bekannte Blickrichtung. Der Ring liegt über dem Spiel und ist durchklickbar; das Spiel muss im Fenster- oder randlosen Modus laufen.'),
          el('div', { id: 'ringWarn', class: 'hint', style: 'color:var(--warn,#ffb020);margin-bottom:8px;display:none' }, '⚠ Der Squad-Radar läuft gerade nicht – ohne sie bleibt der Ring leer.'),
          el('label', { class: 'check', style: 'margin-bottom:10px' }, el('input', { type: 'checkbox', id: 'ringEnable', onchange: e => set({ enabled: e.target.checked }) }), el('b', {}, 'Pfeile anzeigen')),
          el('div', { class: 'formrow' }, el('label', {}, 'Wer'),
            el('div', { style: 'display:flex;flex-direction:column;gap:6px;flex:1' },
              el('div', {}, radio('ringWho', 'all', 'alle Squad-Mitglieder', v => set({ who: v })), radio('ringWho', 'pick', 'nur diese:', v => set({ who: v }))),
              el('div', { id: 'ringNums', style: 'display:flex;flex-wrap:wrap;gap:6px' }))),
          el('div', { class: 'formrow' }, el('label', {}, 'Anzeige'),
            el('div', {}, radio('ringLabel', 'arrow', 'nur Pfeil', v => set({ label: v })), radio('ringLabel', 'num', 'Pfeil + Nummer', v => set({ label: v })), radio('ringLabel', 'name', 'Pfeil + Nummer + Name', v => set({ label: v })))),
          el('div', { class: 'formrow' }, el('label', {}, 'Zusatz'),
            el('label', { class: 'check', style: 'white-space:nowrap;margin-right:12px' }, el('input', { type: 'checkbox', id: 'ringDist', style: 'flex:none', onchange: e => set({ dist: e.target.checked }) }), 'Entfernung dazu'),
            el('label', { class: 'check', style: 'white-space:nowrap' }, el('input', { type: 'checkbox', id: 'ringStale', style: 'flex:none', onchange: e => set({ stale: e.target.checked }) }), 'zuletzt gesehene Position (blass) weiter zeigen')),
          el('div', { class: 'formrow' }, el('label', {}, 'Farbe'),
            el('div', {}, radio('ringCol', 'player', 'je Spieler eine Farbe', v => set({ colorMode: v })), radio('ringCol', 'one', 'eine Farbe:', v => set({ colorMode: v }))),
            el('input', { type: 'color', id: 'ringColor', style: 'flex:none;width:46px;padding:0', oninput: e => set({ color: e.target.value }) })),
          slider('ringRadius', 'radius', 'Abstand', 50, 300, 1, 'px vom Fadenkreuz'),
          slider('ringSize', 'size', 'Pfeilgröße', 14, 64, 1, 'px'),
          slider('ringOpa', 'opacity', 'Deckkraft', 0.2, 1, 0.05, ''),
          el('div', { class: 'formrow' }, el('label', {}, 'Mitte'),
            el('label', { class: 'check', style: 'white-space:nowrap' }, el('input', { type: 'checkbox', id: 'ringFollow', style: 'flex:none', onchange: e => set({ follow: e.target.checked }) }), 'dem Versatz meines Crosshairs folgen')),
          el('div', { class: 'formrow' }, el('label', {}, 'Versatz (px)'),
            el('input', { type: 'number', id: 'ringDx', min: -300, max: 300, step: 1, style: 'width:70px;flex:none', onchange: () => setOff() }), el('span', { class: 'hint', style: 'margin:0' }, 'rechts'),
            el('input', { type: 'number', id: 'ringDy', min: -300, max: 300, step: 1, style: 'width:70px;flex:none', onchange: () => setOff() }), el('span', { class: 'hint', style: 'margin:0' }, 'runter'),
            el('button', { onclick: () => set({ dx: 0, dy: 0 }) }, 'Zurücksetzen')),
          el('div', { class: 'formrow' }, el('label', {}, 'Vorschau'), el('canvas', { id: 'ringPrev', style: 'border:1px solid var(--line);border-radius:6px;width:300px;height:300px;background:#1b2330' })),
          el('div', { class: 'hint' }, 'Die Vorschau zeigt Beispielspieler. Stehen zwei Spieler fast in derselben Richtung, überlappen sich ihre Beschriftungen. Die Entfernungen sind so genau wie die Eichung der Karte (🎯 Minimap → Eichen). Ob der Anti-Cheat des Spiels Overlay-Fenster toleriert, kann das Tool nicht garantieren.'))));
    document.body.append(modal);
    modal.addEventListener('mousedown', e => { if (e.target === modal) close(); });
    const nums = $('ringNums');
    for (let n = 1; n <= 12; n++) nums.append(el('label', { class: 'check', style: 'white-space:nowrap;min-width:54px' }, el('input', { type: 'checkbox', 'data-n': n, style: 'flex:none', onchange: toggleNum }), el('span', { id: 'ringN' + n }, String(n))));
  }

  function toggleNum() {
    const nums = [...document.querySelectorAll('#ringNums input')].filter(i => i.checked).map(i => Number(i.dataset.n));
    set({ nums, who: 'pick' });
  }
  function setOff() { set({ dx: Number($('ringDx').value), dy: Number($('ringDy').value) }); }

  async function set(patch) {
    try { const r = await R.api.invoke('ring:set', patch); R.cfg = r.config; render(); } catch (e) { /* Fenster zu */ }
  }

  function preview() {
    const cv = $('ringPrev'); if (!cv) return;
    const size = 300, k = window.devicePixelRatio || 1, x = cv.getContext('2d');
    cv.width = Math.round(size * k); cv.height = Math.round(size * k);
    x.setTransform(k, 0, 0, k, 0, 0); x.clearRect(0, 0, size, size);
    // Fadenkreuz-Andeutung und Beispielspieler; die Vorschau ist verkleinert, damit der Ring hineinpasst
    const f = Math.min(1, 125 / (R.cfg.radius + R.cfg.size * 1.4));
    x.strokeStyle = 'rgba(255,255,255,.6)'; x.lineWidth = 1; x.beginPath(); x.moveTo(140, 150); x.lineTo(160, 150); x.moveTo(150, 140); x.lineTo(150, 160); x.stroke();
    const demo = { headingKnown: true, rows: [
      { num: 2, name: 'Sigi9', state: 'live', angle: 20, dist: '100 m', rel: true },
      { num: 3, name: 'MalloryKnoxx', state: 'live', angle: 95, dist: '45 m', rel: true },
      { num: 4, name: 'AduvanautVS', state: 'last', angle: 200, dist: '150 m', rel: true },
      { num: 7, name: 'AskiiVS', state: 'live', angle: 300, dist: '60 m', rel: true },
    ] };
    x.save(); x.translate(150, 150); x.scale(f, f); x.translate(-150, -150);
    Ring.draw(x, demo, { ...R.cfg, who: 'all' }, 150, 150);
    x.restore();
  }

  function render() {
    const c = R.cfg; if (!c || !$('ringModal')) return;
    $('ringEnable').checked = c.enabled;
    $('ringWarn').style.display = R.running ? 'none' : '';
    for (const i of document.querySelectorAll('input[name=ringWho]')) i.checked = i.value === c.who;
    for (const i of document.querySelectorAll('input[name=ringLabel]')) i.checked = i.value === c.label;
    for (const i of document.querySelectorAll('input[name=ringCol]')) i.checked = i.value === c.colorMode;
    $('ringDist').checked = c.dist; $('ringStale').checked = c.stale; $('ringFollow').checked = c.follow;
    $('ringColor').value = c.color;
    for (const i of document.querySelectorAll('#ringNums input')) i.checked = c.nums.includes(Number(i.dataset.n));
    for (let n = 1; n <= 12; n++) { const e = $('ringN' + n), p = R.list.find(l => l.num === n); if (e) e.textContent = p ? `${n} · ${p.name}` : String(n); }
    const sv = (id, v) => { const a = $(id), b = $(id + 'R'); if (a && document.activeElement !== a) a.value = v; if (b) b.value = v; };
    sv('ringRadius', c.radius); sv('ringSize', c.size); sv('ringOpa', c.opacity);
    for (const [id, v] of [['ringDx', c.dx], ['ringDy', c.dy]]) { const i = $(id); if (document.activeElement !== i) i.value = v; }
    preview();
  }

  async function load() {
    try { const r = await R.api.invoke('ring:get'); R.cfg = r.config; R.list = r.list || []; R.running = !!r.running; } catch (_) { return false; }
    return true;
  }
  async function open() {
    build();
    $('ringModal').style.display = 'flex';
    if (await load()) render();
    clearInterval(R.timer);
    R.timer = setInterval(async () => { if (await load()) render(); }, 2000);
  }
  function close() { const m = $('ringModal'); if (m) m.style.display = 'none'; clearInterval(R.timer); R.timer = null; }

  function init({ api }) {
    R.api = api;
    const b = $('btnRing'); if (b) b.onclick = open;
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('ringModal') && $('ringModal').style.display !== 'none') close(); });
  }
  window.RingUI = { init, open, close, _state: R };
})();
