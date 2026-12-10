// Panel rechts neben der Squad-Liste: pro Squad-Mitglied ein Pfeil (Richtung relativ zu deinem Blick) und die Entfernung, in der Zeile seines Namens.
(function () {
  'use strict';

  const S = { root: null, last: null, renders: 0 };

  function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  function arrow(angle) {
    return `<span class="arrow"><svg viewBox="0 0 20 20" style="transform:rotate(${Number(angle) || 0}deg)" stroke-width="1.4" stroke-linejoin="round"><polygon points="10,1.5 17,17 10,13 3,17"/></svg></span>`;
  }

  // Eine Zeile je Spieler, senkrecht genau neben seinem Namen in der Squad-Liste (r.y = Anteil der Listenhöhe): Pfeil + Entfernung
  function rowHtml(r, H) {
    const top = Math.round(r.y * H - 10);
    if (r.state === 'none') return `<div class="r none" style="top:${top}px"><span class="arrow"></span><span class="d">–</span></div>`;
    const norel = r.rel === false ? ' norel' : '';
    const ar = r.near ? '<span class="arrow"></span>' : arrow(r.angle);
    const d = r.near ? '<span class="d near">bei dir</span>' : `<span class="d">${esc(r.dist)}</span>`;
    return `<div class="r ${r.state}${norel}" style="top:${top}px">${ar}${d}</div>`;
  }

  function render(view) {
    if (!S.root) return;
    S.last = view;
    const v = view || { rows: [] };
    const H = window.innerHeight || 160;
    const parts = [];
    if (v.move) parts.push('<div class="hint">Entsperrt – ziehen</div>');
    else if (v.rotates === false) {
      parts.push(v.heading == null ? '<div class="hd bad">Blick ?</div>' : `<div class="hd">Blick ${esc(v.headingName || '')} ${Math.round(v.heading)}°</div>`);
    }
    for (const r of v.rows || []) if (r.y != null) parts.push(rowHtml(r, H));
    S.root.innerHTML = parts.join('');
    const ly = Number.isFinite(v.lockY) ? v.lockY : Math.round(H * 0.55);
    for (const el of S.root.querySelectorAll('.hd,.hint')) el.style.top = (ly + 2) + 'px';
    S.root.classList.toggle('moving', !!v.move);
    if (S.lock) {
      S.lock.style.display = v.noLock ? 'none' : '';
      S.lock.style.top = (ly + 5) + 'px';
      const t = v.move ? '🔓' : '🔒';
      if (S.lock.textContent !== t) S.lock.textContent = t;
      S.lock.classList.toggle('open', !!v.move);
      S.lock.title = v.move ? 'Entsperrt – klicken zum Fixieren' : 'Gesperrt – klicken zum Entsperren und Verschieben';
    }
    S.renders++;
  }

  function init({ api, root }) {
    S.root = root;
    S.api = api;
    S.lock = document.getElementById('lock');
    render({ rows: [] });
    api.on('radar', render);
    // Verschiebe-Modus (Fenster nimmt dann Mausklicks an): ziehen = Panel bewegen, „Fertig“ beendet den Modus
    let drag = null;
    S.root.addEventListener('mousedown', e => {
      if (!S.last || !S.last.move || e.button !== 0) return;
      drag = { x: e.screenX, y: e.screenY };
      api.invoke('radar:drag', { phase: 'start' }).catch(() => {});
      e.preventDefault();
    });
    // Schloss: bleibt immer klickbar (Maus darauf -> Hauptprozess schaltet Klicks für das Fenster ein)
    if (S.lock) {
      S.lock.addEventListener('mouseenter', () => api.invoke('radar:hover', { over: true }).catch(() => {}));
      S.lock.addEventListener('mouseleave', () => api.invoke('radar:hover', { over: false }).catch(() => {}));
      S.lock.addEventListener('click', () => api.invoke('vision:panelmove', { move: !(S.last && S.last.move) }).catch(() => {}));
    }
    window.addEventListener('mousemove', e => { if (drag) api.invoke('radar:drag', { phase: 'move', ddx: e.screenX - drag.x, ddy: e.screenY - drag.y }).catch(() => {}); });
    window.addEventListener('mouseup', e => { if (drag) { const d = drag; drag = null; api.invoke('radar:drag', { phase: 'end', ddx: e.screenX - d.x, ddy: e.screenY - d.y }).catch(() => {}); } });
  }

  window.Radar = { init, render, _state: S };
})();
