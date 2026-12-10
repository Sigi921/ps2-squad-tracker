// Screenshot-Import: Bild einfügen (Strg+V) -> Namensspalten werden automatisch gefunden und gelesen
// -> Ergebnis prüfen, Rückfragen beantworten. Rückfall: Rahmen selbst ziehen.
(function () {
  'use strict';

  const FACTION = { 1: '#a45bd6', 2: '#2f7fe0', 3: '#d94444', 4: '#9aa3b5' };
  const FACTION_NAME = { 1: 'VS', 2: 'NC', 3: 'TR', 4: 'NSO' };
  const EMPTY_SHARE = 0.004; // weniger heller Text = leere Squad-Spalte

  const IMP = {
    api: null, getS: null, refresh: null,
    img: null,          // { data, width, height } Originalbild
    src: null,          // Offscreen-Canvas mit Originalbild
    scale: 1,           // Anzeige-Maßstab der Vorschau
    manual: false, rect: null,   // manueller Rahmen
    auto: null,         // erkanntes Layout { big, sides, ... } + skipped
    imgId: 0,           // zählt geladene Bilder (erneutes Auto-Lesen ersetzt nur die Zeilen des aktuellen Bildes)
    rows: [], run: 0, busy: false, token: 0,
    queue: [], current: null,
  };

  function el(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k === 'class') e.className = v;
      else if (k === 'style') e.style.cssText = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v);
    }
    for (const kid of kids) if (kid !== null && kid !== undefined && kid !== false) e.append(kid);
    return e;
  }
  const $ = id => document.getElementById(id);
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // ------------------------------------------------------------------ Aufbau
  function build() {
    if ($('impModal')) return;
    const modal = el('div', { id: 'impModal', class: 'modal-back', style: 'display:none' },
      el('div', { class: 'modal' },
        el('div', { class: 'modal-head' },
          el('h3', {}, '📷 Screenshot importieren'),
          el('div', { class: 'tabs' },
            el('button', { id: 'impTab1', onclick: () => showStep(1) }, '1 · Bild'),
            el('button', { id: 'impTab2', onclick: () => showStep(2) }, '2 · Ergebnis')),
          el('span', { style: 'flex:1' }),
          el('button', { onclick: close }, '✕')),
        el('div', { id: 'impStep1', class: 'modal-body' },
          el('div', { id: 'impHint', class: 'hint', style: 'margin:0 0 8px' },
            'Screenshot der Platoon- oder Squad-Seite einfügen (Strg+V). Die Namensspalten werden automatisch gefunden und gelesen.'),
          el('div', { id: 'impEmpty', class: 'empty-drop' },
            el('div', {}, 'Noch kein Bild. Strg+V drücken (z. B. nach Windows+Shift+S), den Knopf benutzen oder eine Datei wählen:'),
            el('div', { style: 'margin-top:8px;display:flex;gap:8px;align-items:center;flex-wrap:wrap' },
              el('button', { id: 'impPasteBtn2', class: 'primary', onclick: pasteFromClipboard }, '📋 Aus Zwischenablage einfügen'),
              el('input', { type: 'file', id: 'impFile', accept: 'image/*' }))),
          el('div', { id: 'impWrap', class: 'canvas-wrap', style: 'display:none' }, el('canvas', { id: 'impCanvas' })),
          el('div', { class: 'imp-controls' },
            el('label', { class: 'check' }, el('input', { type: 'checkbox', id: 'impTags', checked: 'checked' }), 'Outfit-Tags mitlesen'),
            el('button', { id: 'impPasteBtn', onclick: pasteFromClipboard, title: 'Neues Bild aus der Zwischenablage holen (ersetzt das aktuelle)' }, '📋 Neues Bild einfügen'),
            el('button', { id: 'impRemoveBtn', onclick: removeImage, disabled: 'disabled', title: 'Aktuelles Bild verwerfen' }, '🗑 Bild entfernen'),
            el('button', { id: 'impAutoBtn', onclick: () => autoRun(), disabled: 'disabled' }, '⟳ Automatisch suchen'),
            el('button', { id: 'impManualBtn', onclick: toggleManual, disabled: 'disabled' }, '✎ Bereich selbst markieren'),
            el('span', { style: 'flex:1' }),
            el('span', { id: 'impStatus', class: 'hint', style: 'margin:0' }),
            el('button', { class: 'primary', id: 'impRun', onclick: runManual, style: 'display:none', disabled: 'disabled' }, 'Namen lesen'))),
        el('div', { id: 'impStep2', class: 'modal-body', style: 'display:none' },
          el('div', { id: 'impRows' }),
          el('div', { id: 'impOutfits', class: 'imp-outfits' }),
          el('div', { class: 'imp-controls' },
            el('button', { onclick: () => showStep(1) }, '+ weiteres Bild / Bereich'),
            el('button', { onclick: askAll }, 'Offene Rückfragen'),
            el('button', { onclick: clearRows, title: 'Alle gelesenen Zeilen verwerfen' }, '🗑 Ergebnisse leeren'),
            el('span', { style: 'flex:1' }),
            el('span', { id: 'impCount', class: 'hint', style: 'margin:0' }),
            el('button', { class: 'primary', id: 'impApply', onclick: apply }, 'Übernehmen')))));
    document.body.append(modal);

    const ask = el('div', { id: 'impAsk', class: 'modal-back', style: 'display:none;z-index:60' },
      el('div', { class: 'modal small' },
        el('div', { class: 'modal-head' }, el('h3', {}, 'Welcher Spieler ist gemeint?')),
        el('div', { class: 'modal-body' },
          el('canvas', { id: 'askCrop', class: 'crop-big' }),
          el('div', { id: 'askRead', class: 'hint' }),
          el('div', { id: 'askList', class: 'ask-list' }),
          el('div', { class: 'formrow', style: 'margin-top:8px' },
            el('input', { type: 'text', id: 'askInput', placeholder: 'Name selbst eintippen, z. B. co69la3 oder [DIGT] co69la3' }),
            el('button', { id: 'askSearch', onclick: askSearch }, 'Suchen')),
          el('div', { id: 'askMsg', class: 'hint' }),
          el('div', { class: 'imp-controls' },
            el('button', { onclick: () => askClose('skip') }, 'Überspringen'),
            el('button', { onclick: () => askClose('later') }, 'Später'),
            el('span', { style: 'flex:1' }),
            el('button', { class: 'primary', id: 'askOk', onclick: () => askClose('ok') }, 'Übernehmen')))));
    document.body.append(ask);

    $('impFile').addEventListener('change', e => { if (e.target.files[0]) loadBlob(e.target.files[0]); });
    $('askInput').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); askSearch(); } });
    wireCanvas();
    IMP.api.on('import:progress', p => {
      if (!IMP.busy) return;
      IMP.progress = p.phase === 'wait' ? `Warte auf das Abfrage-Limit der öffentlichen ID … ${p.seconds} s`
        : p.phase === 'ocr' ? `Lese Namen … ${p.done}/${p.total}` : `Gleiche Namen ab … ${p.done}/${p.total}`;
      $('impStatus').textContent = (IMP.stage || '') + IMP.progress;
    });
  }

  function open() { build(); $('impModal').style.display = 'flex'; showStep(IMP.rows.length && !IMP.busy ? 2 : 1); }
  function close() { if ($('impModal')) $('impModal').style.display = 'none'; }

  function showStep(n) {
    $('impStep1').style.display = n === 1 ? '' : 'none';
    $('impStep2').style.display = n === 2 ? '' : 'none';
    $('impTab1').classList.toggle('on', n === 1);
    $('impTab2').classList.toggle('on', n === 2);
    if (n === 2) renderRows();
  }

  function status(t) { $('impStatus').textContent = t; }

  // ------------------------------------------------------------------ Bild laden
  function loadBlob(blob) {
    build();
    createImageBitmap(blob).then(bmp => {
      const c = document.createElement('canvas');
      c.width = bmp.width; c.height = bmp.height;
      const ctx = c.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      IMP.src = c;
      IMP.img = ctx.getImageData(0, 0, bmp.width, bmp.height);
      IMP.token++;                      // läuft noch eine Analyse des alten Bildes, wird sie verworfen
      IMP.imgId++;
      IMP.rect = null; IMP.auto = null; IMP.tagRect = null; IMP.manual = false;
      $('impEmpty').style.display = 'none';
      $('impWrap').style.display = '';
      $('impAutoBtn').disabled = false; $('impManualBtn').disabled = false; $('impRemoveBtn').disabled = false;
      setManualUi();
      drawCanvas();
      open();
      showStep(1);
      autoRun();
    }).catch(e => status('Bild konnte nicht geladen werden: ' + e.message));
  }

  // Bild verwerfen -> zurück zum leeren Zustand (bereits gelesene Zeilen bleiben, siehe „Ergebnisse leeren“)
  function dropImageRows() { IMP.rows = IMP.rows.filter(r => r.imgId !== IMP.imgId); }

  function removeImage() {
    build();
    IMP.token++;                         // laufende Analyse abbrechen
    dropImageRows();                     // was aus diesem Bild gelesen wurde, verschwindet mit ihm (andere Bilder bleiben)
    IMP.img = null; IMP.src = null; IMP.rect = null; IMP.auto = null; IMP.tagRect = null; IMP.manual = false;
    $('impWrap').style.display = 'none';
    $('impEmpty').style.display = '';
    $('impFile').value = '';
    $('impAutoBtn').disabled = true; $('impManualBtn').disabled = true; $('impRemoveBtn').disabled = true;
    setManualUi();
    status('');
  }

  // Bild aus der Zwischenablage holen (wie Strg+V, nur per Knopf)
  async function pasteFromClipboard() {
    build();
    try {
      const items = await navigator.clipboard.read();
      for (const it of items) {
        const type = it.types.find(t => t.startsWith('image/'));
        if (type) {
          const blob = await it.getType(type);
          if (IMP.img) { IMP.token++; dropImageRows(); }   // „Neues Bild“ ersetzt das aktuelle samt seiner Ergebnisse
          loadBlob(blob);
          return;
        }
      }
      status('In der Zwischenablage ist kein Bild.');
    } catch (e) {
      status('Zwischenablage nicht lesbar – bitte Strg+V drücken.');
    }
  }

  function clearRows() { IMP.rows = []; renderRows(); }

  function drawCanvas() {
    const cv = $('impCanvas');
    if (!IMP.img) return;
    const maxW = Math.min(1040, window.innerWidth - 80);
    IMP.scale = Math.min(1, maxW / IMP.img.width);
    cv.width = Math.round(IMP.img.width * IMP.scale);
    cv.height = Math.round(IMP.img.height * IMP.scale);
    cv.style.width = cv.width + 'px'; cv.style.height = cv.height + 'px';
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(IMP.src, 0, 0, cv.width, cv.height);
    const box = (r, color, dash, label) => {
      const s = scaled(r);
      ctx.setLineDash(dash ? [5, 4] : []); ctx.strokeStyle = color; ctx.lineWidth = 2;
      ctx.strokeRect(s.x, s.y, s.w, s.h); ctx.setLineDash([]);
      if (label) { ctx.fillStyle = color; ctx.font = '12px sans-serif'; ctx.fillText(label, s.x + 3, Math.max(12, s.y - 4)); }
    };
    if (IMP.auto && !IMP.manual) {
      box(IMP.auto.big.name, '#4da3ff', false, 'Namen');
      if (IMP.tagRect) box(IMP.tagRect, '#ffb020', true, 'Tags');
      for (const s of IMP.auto.sides) box(s.name, s.empty ? '#6b7690' : '#4da3ff', s.empty, s.label + (s.empty ? ' (leer)' : ''));
    }
    if (IMP.manual && IMP.rect) {
      const r = scaled(IMP.rect);
      ctx.fillStyle = 'rgba(0,0,0,.55)';
      ctx.fillRect(0, 0, cv.width, r.y); ctx.fillRect(0, r.y + r.h, cv.width, cv.height - r.y - r.h);
      ctx.fillRect(0, r.y, r.x, r.h); ctx.fillRect(r.x + r.w, r.y, cv.width - r.x - r.w, r.h);
      box(IMP.rect, '#4da3ff', false);
      const tr = manualTagRect(IMP.rect);
      if (tr && $('impTags').checked) box(tr, '#ffb020', true);
    }
  }
  const scaled = r => ({ x: r.x * IMP.scale, y: r.y * IMP.scale, w: r.w * IMP.scale, h: r.h * IMP.scale });

  // ------------------------------------------------------------------ Manueller Rahmen (Rückfall)
  function manualTagRect(r) {
    const tw = Math.min(Math.round(r.w * 0.55), r.x);
    return tw >= 16 ? { x: r.x - tw, y: r.y, w: tw, h: r.h } : null;
  }

  function setManualUi() {
    $('impRun').style.display = IMP.manual ? '' : 'none';
    $('impManualBtn').textContent = IMP.manual ? '↩ zurück zu automatisch' : '✎ Bereich selbst markieren';
    $('impCanvas').style.cursor = IMP.manual ? 'crosshair' : 'default';
    if (IMP.manual) {
      $('impHint').textContent = 'Rahmen nur um die Spielernamen ziehen (ohne Outfit-Tag und ohne Zahl davor), dann „Namen lesen“.';
    } else {
      $('impHint').textContent = 'Screenshot der Platoon- oder Squad-Seite einfügen (Strg+V). Die Namensspalten werden automatisch gefunden und gelesen.';
    }
  }

  function toggleManual() {
    IMP.manual = !IMP.manual;
    IMP.token++;
    setManualUi();
    drawCanvas();
    if (IMP.manual) status('Rahmen um die Namen ziehen.'); else autoRun();
  }

  function wireCanvas() {
    const cv = $('impCanvas');
    let start = null;
    const pos = e => { const b = cv.getBoundingClientRect(); return { x: Math.max(0, Math.min(cv.width, e.clientX - b.left)), y: Math.max(0, Math.min(cv.height, e.clientY - b.top)) }; };
    cv.addEventListener('mousedown', e => { if (IMP.manual) start = pos(e); });
    window.addEventListener('mousemove', e => {
      if (!start) return;
      const p = pos(e);
      IMP.rect = {
        x: Math.round(Math.min(start.x, p.x) / IMP.scale), y: Math.round(Math.min(start.y, p.y) / IMP.scale),
        w: Math.round(Math.abs(p.x - start.x) / IMP.scale), h: Math.round(Math.abs(p.y - start.y) / IMP.scale),
      };
      drawCanvas();
    });
    window.addEventListener('mouseup', () => {
      if (!start) return;
      start = null;
      const ok = IMP.rect && IMP.rect.w >= 20 && IMP.rect.h >= 14;
      $('impRun').disabled = !ok;
      status(ok ? `Bereich ${IMP.rect.w}×${IMP.rect.h} px – bereit.` : 'Rahmen zu klein.');
    });
    $('impTags').addEventListener('change', drawCanvas);
  }

  async function runManual() {
    if (IMP.busy || !IMP.img || !IMP.rect) return;
    IMP.busy = true; IMP.stage = '';
    $('impRun').disabled = true;
    try {
      const tag = $('impTags').checked ? manualTagRect(IMP.rect) : null;
      const n = await analyzeRegion(IMP.rect, tag, 5, IMP.token);
      status(`${n} Zeilen gelesen.`);
      showStep(2);
      askAll();
    } catch (e) { status('Fehler: ' + e.message); }
    finally { IMP.busy = false; $('impRun').disabled = !IMP.rect; }
  }

  // ------------------------------------------------------------------ Bildverarbeitung / OCR
  async function toPng(image) {
    const c = document.createElement('canvas');
    c.width = image.width; c.height = image.height;
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
    const blob = await new Promise(res => c.toBlob(res, 'image/png'));
    return new Uint8Array(await blob.arrayBuffer());
  }

  // Wörter in einem Bildausschnitt suchen (Anker: OUTFIT, LOCATION, Squad-Namen)
  // opts siehe Prep.locateImage: invertiertes Graubild (findet die kleinen, dunklen Spaltenköpfe) oder Farbbild
  async function locate(region, factor, psm, opts) {
    const { image, pad } = Prep.locateImage(IMP.img, region, factor, opts || {});
    const res = await IMP.api.invoke('import:locate', { png: await toPng(image), region, factor, pad, psm });
    if (!res.ok) throw new Error(res.error);
    return res.words;
  }

  async function autoRun() {
    if (IMP.busy || !IMP.img || IMP.manual) return;
    IMP.busy = true; IMP.stage = '';
    const token = ++IMP.token;
    $('impAutoBtn').disabled = true;
    try {
      const W = IMP.img.width, H = IMP.img.height;
      status('Suche Spaltenköpfe …');
      await sleep(30);
      const lay = await Layout.detect((r, f, p, o) => locate(r, f, p, o), { width: W, height: H }, {
        cancelled: () => token !== IMP.token,
        onAttempt: (i, n) => status(`Suche Spaltenköpfe … (${i}/${n})`),
      });
      if (token !== IMP.token) return;
      if (!lay) throw new Error('NOHEADER');
      const s = lay.scale;

      // leere Squad-Spalten überspringen
      for (const sd of lay.sides) sd.empty = Layout.textShare(IMP.img, sd.name) < EMPTY_SHARE;
      IMP.auto = lay;
      IMP.tagRect = $('impTags').checked ? lay.big.tag : null;
      dropImageRows();   // erneutes Lesen desselben Bildes ersetzt dessen alte Zeilen
      drawCanvas();
      const used = lay.sides.filter(x => !x.empty);
      status(lay.page === 'squad'
        ? 'Gefunden: Squad-Liste.'
        : `Gefunden: große Liste${lay.sides.length ? ' + ' + lay.sides.map(x => x.label[0] + x.label.slice(1).toLowerCase() + (x.empty ? ' (leer)' : '')).join(', ') : ''}.`);
      await sleep(250);

      const F = Math.max(2, Math.min(6, 5 / s));
      const regions = [{ name: lay.big.name, tag: IMP.tagRect, title: 'Liste' }, ...used.map(x => ({ name: x.name, tag: null, title: x.label }))];
      let total = 0, i = 0;
      for (const r of regions) {
        i++;
        IMP.stage = `Liste ${i}/${regions.length} · `;
        status(IMP.stage + 'Bereite Bild vor …');
        total += await analyzeRegion(r.name, r.tag, F, token);
        if (token !== IMP.token) return;
      }
      IMP.stage = '';
      status(`${total} Zeilen gelesen.`);
      showStep(2);
      askAll();
    } catch (e) {
      if (token !== IMP.token) return;   // Bild wurde inzwischen ersetzt/entfernt
      IMP.manual = true; setManualUi(); drawCanvas();
      status(e.message === 'NOHEADER'
        ? 'Spaltenköpfe nicht gefunden – bitte Bereich selbst markieren (Rahmen um die Namen ziehen).'
        : 'Fehler: ' + e.message + ' – Bereich selbst markieren.');
    } finally {
      IMP.busy = false; IMP.stage = '';
      $('impAutoBtn').disabled = !IMP.img;
    }
  }

  // Eine Namensregion (plus optional Tag-Spalte) lesen und die Zeilen zur Ergebnisliste hinzufügen
  async function analyzeRegion(rect, tagRect, F, token) {
    const mk = async (region, only) => {
      const out = [];
      for (const v of Prep.variants(IMP.img, region, F)) {
        if (only && !only.includes(v.id)) continue;
        out.push({ id: v.id, factor: v.factor, pad: v.pad, png: await toPng(v.image) });
      }
      return out;
    };
    const variants = await mk(rect);
    const tagVariants = tagRect ? await mk(tagRect, ['g130', 'g150']) : [];
    status((IMP.stage || '') + 'Lese Namen …');
    const res = await IMP.api.invoke('import:analyze', { variants, tagVariants, region: rect, tagRegion: tagRect });
    if (!res.ok) throw new Error(res.error);
    if (token !== undefined && token !== IMP.token) return 0;   // Bild wurde inzwischen ersetzt/entfernt: Ergebnis verwerfen
    IMP.run++;
    const cx = tagRect ? tagRect.x : rect.x;
    const cw = rect.x + rect.w - cx;
    const pitch = res.pitch || 30;
    for (const row of res.rows) {
      IMP.rows.push({
        ...row, id: 'r' + IMP.run + '_' + row.id, srcCanvas: IMP.src, imgId: IMP.imgId,
        crop: { x: Math.max(0, cx), y: Math.max(0, Math.round(row.ym - pitch * 0.5)), w: cw, h: Math.round(pitch) },
        selected: row.state === 'ok',
      });
    }
    return res.rows.length;
  }

  // ------------------------------------------------------------------ Ergebnisliste
  function drawCrop(canvas, row, maxW) {
    const ctx = canvas.getContext && canvas.getContext('2d');
    const src = row.srcCanvas || IMP.src;
    if (!ctx || !src) return;
    const c = row.crop;
    const f = Math.max(1, Math.min(maxW / c.w, 6));
    canvas.width = Math.round(c.w * f); canvas.height = Math.round(c.h * f);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(src, c.x, c.y, c.w, c.h, 0, 0, canvas.width, canvas.height);
  }

  const BADGE = {
    ok: ['✔ sicher', 'b-ok'], confirmed: ['✔ bestätigt', 'b-ok'],
    ask: ['❓ bitte prüfen', 'b-ask'], none: ['✖ nicht erkannt', 'b-none'], skipped: ['– übersprungen', 'b-none'],
  };
  function rowStatus(row) { return row.handled === 'ok' ? 'confirmed' : row.handled === 'skip' ? 'skipped' : row.state; }

  function renderRows() {
    const box = $('impRows');
    box.textContent = '';
    if (!IMP.rows.length) { box.append(el('div', { class: 'empty', style: 'padding:14px' }, 'Noch keine Namen gelesen.')); }
    for (const row of IMP.rows) {
      const st = rowStatus(row);
      const [label, cls] = BADGE[st];
      const cv = el('canvas', { class: 'crop-small' });
      const cb = el('input', { type: 'checkbox' });
      cb.checked = !!(row.selected && row.pick);
      cb.disabled = !row.pick;
      cb.addEventListener('change', () => { row.selected = cb.checked; renderMeta(); });
      const who = row.pick
        ? [el('span', { class: 'fac', style: 'background:' + (FACTION[row.pick.faction] || '#666') }),
           el('b', {}, row.pick.name), row.pick.tag ? el('span', { class: 'tag' }, ' [' + row.pick.tag + ']') : '',
           el('span', { class: 'tag' }, ' ' + (FACTION_NAME[row.pick.faction] || ''))]
        : [el('span', { class: 'empty' }, '— nicht zugeordnet —')];
      box.append(el('div', { class: 'imp-row' },
        cb, cv,
        el('div', { style: 'flex:1;min-width:0' },
          el('div', {}, ...who),
          el('div', { class: 'hint', style: 'margin:2px 0 0' }, 'gelesen: ' + row.readings.slice(0, 3).join(' · ') + (row.tagReadings && row.tagReadings.length ? '   Tag: ' + row.tagReadings.slice(0, 2).join(' · ') : ''))),
        el('span', { class: 'badge ' + cls }, label),
        el('button', { onclick: () => { IMP.queue = [row]; nextAsk(); } }, row.state === 'ok' ? 'Ändern' : 'Prüfen …'),
        el('button', { title: 'Zeile entfernen', onclick: () => { IMP.rows = IMP.rows.filter(x => x !== row); renderRows(); } }, '✕')));
      drawCrop(cv, row, 200);
    }
    renderMeta();
  }

  function selectedPlayers() {
    const seen = new Map();
    for (const r of IMP.rows) if (r.selected && r.pick && !seen.has(r.pick.id)) seen.set(r.pick.id, r.pick);
    return [...seen.values()];
  }

  function renderMeta() {
    const S = IMP.getS();
    const players = selectedPlayers();
    $('impCount').textContent = `${players.length} Spieler ausgewählt`;
    $('impApply').disabled = !players.length;
    const known = new Set(((S.roster && S.roster.outfits) || []).map(o => (o.alias || '').toLowerCase()));
    for (const t of (S.config && S.config.extraOutfits) || []) known.add(t.toLowerCase());
    const tags = [...new Set(players.map(p => p.tag).filter(t => t && !known.has(t.toLowerCase())))];
    const box = $('impOutfits');
    const prev = new Map([...box.querySelectorAll('input')].map(i => [i.dataset.tag, i.checked]));
    box.textContent = '';
    if (tags.length) {
      box.append(el('span', { class: 'hint', style: 'margin:0 8px 0 0' }, 'Diese Outfits zur Liste hinzufügen (für die 5-Minuten-Aktualisierung):'));
      for (const t of tags) {
        const cb = el('input', { type: 'checkbox', 'data-tag': t });
        cb.checked = prev.has(t) ? prev.get(t) : true;
        box.append(el('label', { class: 'check chip' }, cb, '[' + t + ']'));
      }
    }
  }

  async function apply() {
    const players = selectedPlayers().map(p => ({ id: p.id, name: p.name, faction: p.faction }));
    const outfits = [...$('impOutfits').querySelectorAll('input:checked')].map(i => i.dataset.tag);
    $('impApply').disabled = true;
    const res = await IMP.api.invoke('import:apply', { players, outfits });
    if (res && res.ok) {
      IMP.rows = []; IMP.rect = null; IMP.auto = null;
      if (IMP.refresh) await IMP.refresh();
      close();
    } else {
      $('impCount').textContent = 'Fehler beim Übernehmen.';
      $('impApply').disabled = false;
    }
  }

  // ------------------------------------------------------------------ Rückfrage-Fenster
  function askAll() {
    IMP.queue = IMP.rows.filter(x => x.state !== 'ok' && !x.handled);
    nextAsk();
  }

  function nextAsk() {
    const row = IMP.queue.shift();
    if (!row) { $('impAsk').style.display = 'none'; IMP.current = null; renderRows(); return; }
    IMP.current = { row, cands: [...row.candidates], pickId: null };
    const top = row.pick || row.candidates[0];
    IMP.current.pickId = top ? top.id : null;
    $('impAsk').style.display = 'flex';
    $('askInput').value = '';
    $('askMsg').textContent = '';
    $('askRead').textContent = 'Gelesen: ' + row.readings.slice(0, 4).join(' · ') + (row.tagReadings && row.tagReadings.length ? '   · Tag: ' + row.tagReadings.slice(0, 2).join(' · ') : '') +
      (row.truncated ? '   · Name ist im Spiel abgeschnitten („…“)' : '');
    drawCrop($('askCrop'), row, 520);
    renderAsk();
    setTimeout(() => $('askInput').focus(), 0);
  }

  function renderAsk() {
    const cur = IMP.current;
    const list = $('askList');
    list.textContent = '';
    if (!cur.cands.length) list.append(el('div', { class: 'empty' }, 'Kein Vorschlag – bitte Namen unten eintippen.'));
    for (const c of cur.cands) {
      const rb = el('input', { type: 'radio', name: 'askPick' });
      rb.checked = cur.pickId === c.id;
      rb.addEventListener('change', () => { cur.pickId = c.id; renderAskOk(); });
      list.append(el('label', { class: 'ask-item' }, rb,
        el('span', { class: 'fac', style: 'background:' + (FACTION[c.faction] || '#666') }),
        el('b', {}, c.name), c.tag ? el('span', { class: 'tag' }, ' [' + c.tag + ']') : '',
        el('span', { class: 'tag' }, ' ' + (FACTION_NAME[c.faction] || '')),
        el('span', { style: 'flex:1' }),
        el('span', { class: 'tag' }, (c.source === 'roster' ? 'Outfit-Liste' : 'Census') + ' · ' + Math.round(c.score * 100) + '%')));
    }
    renderAskOk();
  }

  function renderAskOk() { $('askOk').disabled = !IMP.current || !IMP.current.cands.some(c => c.id === IMP.current.pickId); }

  async function askSearch() {
    const cur = IMP.current;
    const text = $('askInput').value.trim();
    if (!cur || !text) return;
    $('askMsg').textContent = 'Suche …';
    const res = await IMP.api.invoke('import:search', text);
    if (!res.ok) { $('askMsg').textContent = 'Fehler: ' + res.error; return; }
    if (!res.list.length) { $('askMsg').textContent = `„${text}“ nicht gefunden.`; return; }
    for (const c of res.list.slice().reverse()) {
      cur.cands = cur.cands.filter(x => x.id !== c.id);
      cur.cands.unshift(c);
    }
    cur.pickId = res.list[0].id;
    $('askMsg').textContent = res.list[0].score === 1 ? 'Gefunden.' : 'Keinen exakten Treffer – ähnliche Namen:';
    renderAsk();
  }

  function askClose(kind) {
    const cur = IMP.current;
    if (!cur) return;
    const row = cur.row;
    if (kind === 'ok') {
      const c = cur.cands.find(x => x.id === cur.pickId);
      if (!c) return;
      row.pick = c; row.selected = true; row.handled = 'ok';
    } else if (kind === 'skip') {
      row.pick = null; row.selected = false; row.handled = 'skip';
    }
    nextAsk();
  }

  // ------------------------------------------------------------------ Start
  function init({ api, getS, refresh }) {
    IMP.api = api; IMP.getS = getS; IMP.refresh = refresh;
    const btn = $('btnImport');
    if (btn) btn.onclick = open;
    document.addEventListener('paste', e => {
      const items = (e.clipboardData && e.clipboardData.items) || [];
      for (const it of items) {
        if (it.type && it.type.startsWith('image/')) { e.preventDefault(); loadBlob(it.getAsFile()); return; }
      }
    });
    document.addEventListener('dragover', e => e.preventDefault());
    document.addEventListener('drop', e => {
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f && f.type.startsWith('image/')) { e.preventDefault(); loadBlob(f); }
    });
  }

  // Testzugriff (nur für automatische Tests)
  window.ImportUI = { init, open, _state: IMP, _loadRows: rows => { build(); IMP.rows = rows; open(); showStep(2); }, _askAll: askAll };
})();
