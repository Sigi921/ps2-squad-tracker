// Erkennungs-Fenster (unsichtbar): nimmt das Spiel auf, liest die Minimap (Squad-Blasen mit Nummer) und die Squad-Liste.
// Die Blasen werden hier ohne OCR ausgewertet (renderer/minimap.js); die Squad-Liste geht als Bild an den Hauptprozess (OCR, Namensabgleich).
(function () {
  'use strict';
  const MAP_MS = 66;             // Minimap lesen (≈ 15×/s, die Erkennung selbst braucht nur ein paar ms)
  const LIST_MS = 1500;          // Squad-Liste lesen (unveränderte Zeilen kosten fast nichts, Beitritte/Abgänge fallen nach ≈ 1,5 s auf)
  const LIST_SCALE = 3;          // Vergrößerung für die OCR
  const STRIP_MS = 50;           // Kompassleiste lesen (Drehung)
  const STRIP_H = 0.0204;        // Höhe der Leiste als Anteil der Bildhöhe (22 px bei 1080p)

  const S = { hues: [], cvCol: null, mask: null, api: null, video: null, stream: null, timers: [], running: false, busyMap: false, busyList: false, debug: false, mapRect: null, listRect: null, cvMap: null, cvList: null, cvStrip: null, prevStrip: null, turn: 0, turnConf: 0, busyStrip: false, fallback: false, last: null, lastList: [], w: 0, h: 0, how: null, error: null, lastThumb: 0 };

  const $ = id => document.getElementById(id);
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  async function openStream(sourceId) {
    // 1) klassischer Weg für Electron (Quelle per ID), 2) Fallback über getDisplayMedia (Quelle setzt der Hauptprozess)
    try {
      const st = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: sourceId, maxFrameRate: 30 } } });
      S.how = 'getUserMedia';
      return st;
    } catch (e1) {
      try {
        const st = await navigator.mediaDevices.getDisplayMedia({ audio: false, video: { frameRate: 30 } });
        S.how = 'getDisplayMedia';
        return st;
      } catch (e2) { throw new Error('Aufnahme nicht möglich: ' + (e1 && e1.message) + ' / ' + (e2 && e2.message)); }
    }
  }

  async function start(cmd) {
    stop();
    if (cmd.map) S.mapRect = cmd.map;
    if (cmd.list) S.listRect = cmd.list;
    S.mask = cmd.mask || null; S.hues = cmd.hues || [];
    try {
      S.stream = cmd.stream || await openStream(cmd.sourceId);
      S.video.srcObject = S.stream;
      await S.video.play();
      for (let i = 0; i < 50 && !S.video.videoWidth; i++) await sleep(100);
      if (!S.video.videoWidth) throw new Error('Kein Bild von der Quelle');
      S.running = true; S.error = null;
      report();
      S.timers.push(setInterval(mapTick, MAP_MS), setInterval(listTick, LIST_MS), setInterval(stripTick, STRIP_MS), setInterval(report, 1000));
    } catch (e) { S.error = e.message; S.running = false; report(); }
  }

  function stop() {
    S.running = false;
    for (const t of S.timers) clearInterval(t);
    S.timers = [];
    S.prevStrip = null; S.turn = 0;
    if (S.stream) { for (const t of S.stream.getTracks()) t.stop(); S.stream = null; }
  }

  function report() {
    S.api.invoke('vision:status', { capturing: S.running, error: S.error, w: S.video ? S.video.videoWidth : 0, h: S.video ? S.video.videoHeight : 0, how: S.how }).catch(() => {});
  }

  // Anteile (0..1) des Bildes -> Pixelrechteck
  function rect(f, W, H) {
    const x = Math.max(0, Math.min(W - 2, Math.round(f.x * W))), y = Math.max(0, Math.min(H - 2, Math.round(f.y * H)));
    return { x, y, w: Math.max(2, Math.min(W - x, Math.round(f.w * W))), h: Math.max(2, Math.min(H - y, Math.round(f.h * H))) };
  }

  // Bereich des Panels (falls es mit aufgenommen wird) schwärzen, damit es nicht als Karte/Leiste/Liste gelesen wird
  function blank(ctx, area, scale) {
    const m = S.mask; if (!m || !area) return;
    const W = S.video.videoWidth, H = S.video.videoHeight, k = scale || 1;
    const mx = m.x * W, my = m.y * H, mw = m.w * W, mh = m.h * H;
    const x0 = Math.max(mx, area.x), y0 = Math.max(my, area.y), x1 = Math.min(mx + mw, area.x + area.w), y1 = Math.min(my + mh, area.y + area.h);
    if (x1 <= x0 || y1 <= y0) return;
    ctx.fillStyle = '#000';
    ctx.fillRect((x0 - area.x) * k, (y0 - area.y) * k, (x1 - x0) * k, (y1 - y0) * k);
  }

  // ---- Minimap
  async function mapTick() {
    if (!S.running || S.busyMap || !S.video.videoWidth || !S.mapRect) return;
    S.busyMap = true;
    try {
      const W = S.video.videoWidth, H = S.video.videoHeight;
      const r = rect(S.mapRect, W, H);
      if (!S.cvMap) S.cvMap = document.createElement('canvas');
      if (S.cvMap.width !== r.w || S.cvMap.height !== r.h) { S.cvMap.width = r.w; S.cvMap.height = r.h; }
      const ctx = S.cvMap.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(S.video, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
      blank(ctx, r);
      const img = ctx.getImageData(0, 0, r.w, r.h);
      const t0 = performance.now();
      const res = Minimap.findMembers(img, S.hues.length ? { hues: S.hues } : undefined);
      let stars = [];
      try { stars = Minimap.findStars(img, { k: H / 1080 }); } catch (_) { /* Zusatz */ }
      const ms = Math.round(performance.now() - t0);
      S.last = { W, H, r, members: res.members, unknown: res.unknown, ms, at: Date.now() };
      await S.api.invoke('vision:map', {
        w: r.w, h: r.h, ms, t: Date.now(),
        members: res.members.map(m => ({ num: m.num, x: m.x, y: m.y, score: +m.score.toFixed(2) })),
        unknown: res.unknown.map(u => ({ x: u.x, y: u.y })),
        stars: stars.slice(0, 4).map(a => ({ x: a.x, y: a.y, n: a.n })),
      });
      if (S.debug && Date.now() - S.lastThumb > 500) { S.lastThumb = Date.now(); sendThumb(); }
    } catch (e) { S.error = e.message; } finally { S.busyMap = false; }
  }

  // ---- Drehung: Kompassleiste direkt über der Karte
  async function stripTick() {
    if (!S.running || S.busyStrip || !S.video.videoWidth || !S.mapRect) return;
    S.busyStrip = true;
    try {
      const W = S.video.videoWidth, H = S.video.videoHeight;
      const r = rect(S.mapRect, W, H);
      const sh = Math.max(6, Math.round(STRIP_H * H)), y = Math.max(0, r.y - sh);
      if (!S.cvStrip) S.cvStrip = document.createElement('canvas');
      if (S.cvStrip.width !== r.w || S.cvStrip.height !== r.y - y) { S.cvStrip.width = r.w; S.cvStrip.height = Math.max(1, r.y - y); S.prevStrip = null; }
      const ctx = S.cvStrip.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(S.video, r.x, y, r.w, r.y - y, 0, 0, r.w, S.cvStrip.height);
      blank(ctx, { x: r.x, y, w: r.w, h: r.y - y });
      const prof = Minimap.stripProfile(ctx.getImageData(0, 0, r.w, S.cvStrip.height));
      if (S.prevStrip) {
        const m = Minimap.stripShift(S.prevStrip, prof, Math.round(r.w * 0.23));
        S.turnConf = m.conf;
        if (m.ok && Math.abs(m.deg) > 0.2) S.turn += m.deg;
        const lab = Minimap.stripLabels(ctx.getImageData(0, 0, r.w, S.cvStrip.height));
        S.api.invoke('vision:turn', { turn: S.turn, conf: +m.conf.toFixed(2), ok: m.ok, labels: lab.labels, W: lab.W }).catch(() => {});
      }
      S.prevStrip = prof;
    } catch (e) { S.error = e.message; } finally { S.busyStrip = false; }
  }

  // ---- Squad-Liste (OCR im Hauptprozess)
  async function listTick() {
    if (!S.running || S.busyList || !S.video.videoWidth || !S.listRect) return;
    S.busyList = true;
    try {
      const W = S.video.videoWidth, H = S.video.videoHeight;
      const r = rect(S.listRect, W, H);
      if (!S.cvList) S.cvList = document.createElement('canvas');
      let png = null;
      S.tickN = (S.tickN || 0) + 1;
      if (S.fallback || S.tickN % 7 === 1) {            // ganze Liste auf einmal per OCR: Notweg und alle ≈ 10 s als Gegenprobe
        S.cvList.width = r.w * LIST_SCALE; S.cvList.height = r.h * LIST_SCALE;
        const x = S.cvList.getContext('2d');
        x.imageSmoothingQuality = 'high';
        x.filter = 'grayscale(1) contrast(1.4)';
        x.drawImage(S.video, r.x, r.y, r.w, r.h, 0, 0, S.cvList.width, S.cvList.height);
        x.filter = 'none'; blank(x, r, LIST_SCALE);
        png = await new Promise(res => S.cvList.toBlob(b => b.arrayBuffer().then(buf => res(new Uint8Array(buf))), 'image/png'));
      }
      // Farbbild in Originalgröße: daraus liest der Hauptprozess die Namensfarbe (= Farbe der Blasen)
      if (!S.cvCol) S.cvCol = document.createElement('canvas');
      S.cvCol.width = r.w; S.cvCol.height = r.h;
      const cx = S.cvCol.getContext('2d', { willReadFrequently: true });
      cx.drawImage(S.video, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
      blank(cx, r);
      const col = cx.getImageData(0, 0, r.w, r.h);
      const out = await S.api.invoke('vision:list', { png, h: r.h * LIST_SCALE, scale: LIST_SCALE, k: H / 1080, rgb: { w: r.w, h: r.h, data: new Uint8Array(col.data.buffer.slice(0)) } });
      if (out) S.fallback = out.need === 'png';
      if (out && out.lines) S.lastList = out.lines;
      if (out && out.error) S.error = out.error;
    } catch (e) { S.error = e.message; } finally { S.busyList = false; }
  }

  // ---- Vorschau mit Markierungen
  function drawDebug(canvas) {
    const L = S.last; if (!L) return;
    const k = canvas.width / L.r.w;
    const x = canvas.getContext('2d');
    x.imageSmoothingEnabled = false;
    x.drawImage(S.cvMap, 0, 0, canvas.width, canvas.height);
    x.lineWidth = 2; x.font = 'bold 13px sans-serif';
    x.strokeStyle = 'rgba(255,255,255,.6)';
    x.beginPath(); x.moveTo(canvas.width / 2 - 8, canvas.height / 2); x.lineTo(canvas.width / 2 + 8, canvas.height / 2); x.moveTo(canvas.width / 2, canvas.height / 2 - 8); x.lineTo(canvas.width / 2, canvas.height / 2 + 8); x.stroke();
    for (const m of L.members) {
      x.strokeStyle = '#3ecf8e'; x.beginPath(); x.arc(m.x * k, m.y * k, 11 * k / 2 + 6, 0, Math.PI * 2); x.stroke();
      x.fillStyle = 'rgba(0,0,0,.75)'; x.fillRect(m.x * k + 12, m.y * k - 18, 26, 16); x.fillStyle = '#3ecf8e'; x.fillText(String(m.num), m.x * k + 16, m.y * k - 5);
    }
    for (const u of L.unknown) { x.strokeStyle = '#ffb020'; x.setLineDash([4, 3]); x.beginPath(); x.arc(u.x * k, u.y * k, 11 * k / 2 + 6, 0, Math.PI * 2); x.stroke(); x.setLineDash([]); }
  }
  function sendThumb() {
    if (!S.last || !S.cvMap) return;
    const c = document.createElement('canvas');
    c.width = S.last.r.w * 3; c.height = S.last.r.h * 3;
    drawDebug(c);
    S.api.invoke('vision:thumb', {
      thumb: c.toDataURL('image/jpeg', 0.8), ms: S.last.ms, turn: Math.round(S.turn), turnConf: +S.turnConf.toFixed(2),
      members: S.last.members.map(m => ({ num: m.num, score: m.score })), unknown: S.last.unknown.length, list: S.lastList, ts: Date.now(),
    }).catch(() => {});
  }

  async function snapshot() {
    if (!S.running || !S.video.videoWidth) { await S.api.invoke('vision:save', { png: new Uint8Array(0), info: { error: 'noch kein Bild' } }); return; }
    const W = S.video.videoWidth, H = S.video.videoHeight;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    c.getContext('2d').drawImage(S.video, 0, 0, W, H);
    const raw = await new Promise(r => c.toBlob(b => b.arrayBuffer().then(buf => r(new Uint8Array(buf))), 'image/png'));
    await S.api.invoke('vision:save', { png: raw, info: { w: W, h: H, mapRect: S.mapRect, listRect: S.listRect, members: S.last ? S.last.members : [], unknown: S.last ? S.last.unknown : [], list: S.lastList, at: new Date().toISOString() } });
  }

  function init({ api, video }) {
    S.api = api; S.video = video || $('v');
    api.on('vision:cmd', c => {
      if (!c) return;
      if (c.cmd === 'start') { S.debug = !!c.debug; start(c); }
      else if (c.cmd === 'stop') stop();
      else if (c.cmd === 'cfg') { if (c.map) S.mapRect = c.map; if (c.list) S.listRect = c.list; if (c.mask !== undefined) S.mask = c.mask; if (c.hues) S.hues = c.hues; if (c.map || c.list) S.prevStrip = null; }
      else if (c.cmd === 'debug') S.debug = !!c.debug;
      else if (c.cmd === 'snap') snapshot();
    });
  }

  window.Vision = { init, start, stop, mapTick, listTick, stripTick, _state: S };
})();
