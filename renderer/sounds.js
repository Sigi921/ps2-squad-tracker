// Sounds: eingebaute Töne (per WebAudio erzeugt, keine Dateien) + eigene Dateien, Wiedergabe mit Länge/Wiederholungen/Lautstärke.
// UMD: läuft im Overlay, im Hauptfenster (Vorhören) und in Node-Tests (mit Fake-AudioContext).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Sounds = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------------------------------------------------------------- Einstellungen pro Sound
  const DEFAULTS = { volume: 1, seconds: 0, repeats: 1, gapMs: 250 };       // seconds 0 = ganze Länge
  const LIMITS = { volume: [0, 2], seconds: [0, 30], repeats: [1, 20], gapMs: [0, 5000] };

  function clampSetting(key, v) {
    const [lo, hi] = LIMITS[key];
    let n = Number(v);
    if (!isFinite(n)) n = DEFAULTS[key];
    n = Math.min(hi, Math.max(lo, n));
    if (key === 'repeats') n = Math.round(n);
    if (key === 'gapMs') n = Math.round(n);
    if (key === 'seconds' && n > 0 && n < 0.1) n = 0.1;
    return n;
  }

  // ---------------------------------------------------------------- Eingebaute Töne
  // Note: t Start, d Dauer, f Frequenz (f2 = Gleiten), type, g Lautstärke, shape 'decay' (klingt aus) | 'hold' (gehalten), noise = Rauschen (f = Mittenfrequenz)
  const N = (t, d, f, type, g, shape, f2) => ({ t, d, f, type, g, shape, f2 });
  const seq = (freqs, step, d, type, g, shape) => freqs.map((f, i) => N(i * step, d, f, type, g, shape));

  const BUILTIN = [
    { id: 'b:alarm', name: 'Alarm', notes: seq([880, 660, 880, 660, 880, 660], 0.16, 0.13, 'square', 0.22, 'hold') },
    { id: 'b:sirene', name: 'Sirene', notes: [N(0, 0.5, 520, 'sawtooth', 0.2, 'hold', 1000), N(0.5, 0.5, 1000, 'sawtooth', 0.2, 'hold', 520)] },
    { id: 'b:ping2', name: 'Doppel-Ping', notes: [N(0, 0.35, 1319, 'sine', 0.5, 'decay'), N(0.16, 0.45, 1760, 'sine', 0.5, 'decay')] },
    { id: 'b:ping3', name: 'Dreifach-Ping', notes: seq([880, 1109, 1319], 0.12, 0.4, 'sine', 0.45, 'decay') },
    { id: 'b:gong', name: 'Gong', notes: [N(0, 2.2, 196, 'sine', 0.6, 'decay'), N(0, 1.6, 392, 'sine', 0.25, 'decay'), N(0, 1.1, 587, 'sine', 0.15, 'decay'), N(0, 0.8, 1180, 'sine', 0.08, 'decay')] },
    { id: 'b:glocke', name: 'Glocke', notes: [N(0, 1.4, 880, 'sine', 0.45, 'decay'), N(0, 0.9, 2217, 'sine', 0.22, 'decay'), N(0, 0.6, 3520, 'sine', 0.1, 'decay')] },
    { id: 'b:laser', name: 'Laser', notes: [N(0, 0.28, 2000, 'sawtooth', 0.28, 'decay', 150), N(0.32, 0.28, 2000, 'sawtooth', 0.28, 'decay', 150)] },
    { id: 'b:drop', name: 'Bass-Drop', notes: [N(0, 0.8, 160, 'sine', 0.9, 'decay', 35)] },
    { id: 'b:hupe', name: 'Hupe', notes: [N(0, 0.55, 233, 'square', 0.18, 'hold'), N(0, 0.55, 294, 'square', 0.18, 'hold')] },
    { id: 'b:sonar', name: 'Sonar', notes: [N(0, 0.9, 1100, 'sine', 0.5, 'decay'), N(0.5, 0.7, 1100, 'sine', 0.22, 'decay')] },
    { id: 'b:retrodown', name: 'Retro abwärts', notes: seq([659, 523, 415, 311], 0.13, 0.12, 'square', 0.2, 'hold') },
    { id: 'b:retroup', name: 'Retro aufwärts', notes: seq([311, 415, 523, 659], 0.13, 0.12, 'square', 0.2, 'hold') },
    { id: 'b:wuup', name: 'Wuup', notes: [N(0, 0.35, 250, 'triangle', 0.45, 'hold', 1100)] },
    { id: 'b:klack', name: 'Klack', notes: [{ t: 0, d: 0.06, f: 1800, q: 0.8, noise: true, g: 0.9, shape: 'decay' }, N(0, 0.05, 800, 'sine', 0.35, 'decay')] },
    { id: 'b:trommel', name: 'Trommel', notes: [N(0, 0.28, 120, 'sine', 0.7, 'decay', 45), N(0.22, 0.28, 120, 'sine', 0.7, 'decay', 45),
      { t: 0.44, d: 0.2, f: 1500, q: 0.7, noise: true, g: 0.5, shape: 'decay' }, N(0.44, 0.28, 120, 'sine', 0.7, 'decay', 45)] },
    { id: 'b:beep', name: 'Langer Piep', notes: [N(0, 0.6, 1000, 'sine', 0.35, 'hold')] },
  ];
  const builtinById = id => BUILTIN.find(b => b.id === id) || null;
  const naturalDuration = def => Math.max(...def.notes.map(n => n.t + n.d));

  // ---------------------------------------------------------------- Welcher Sound für wen?
  // sounds = config.sounds: { enabled, volume, defaultSound, stopOnAlive, maxParallel, players:{id:soundId|'none'}, settings:{soundId:{…}}, custom:[{id,name}] }
  function settingsOf(sounds, soundId) {
    const raw = (sounds && sounds.settings && sounds.settings[soundId]) || {};
    const out = {};
    for (const k of Object.keys(DEFAULTS)) out[k] = clampSetting(k, raw[k] === undefined ? DEFAULTS[k] : raw[k]);
    return out;
  }

  // Abspiel-Beschreibung für einen Sound (Lautstärke schon mit Master verrechnet) – auch fürs Vorhören
  function resolveSpec(sounds, soundId) {
    if (!soundId || soundId === 'none' || !sounds) return null;
    const b = builtinById(soundId);
    const c = b ? null : (sounds.custom || []).find(x => x.id === soundId);
    if (!b && !c) return null;
    const st = settingsOf(sounds, soundId);
    const master = Math.min(1, Math.max(0, sounds.volume === undefined ? 0.8 : Number(sounds.volume)));
    return {
      id: soundId, name: (b || c).name, kind: b ? 'builtin' : 'custom',
      volume: master * st.volume, seconds: st.seconds, repeats: st.repeats, gapMs: st.gapMs,
      stopOnAlive: sounds.stopOnAlive !== false,
      maxParallel: Math.min(16, Math.max(1, Math.round(Number(sounds.maxParallel) || 4))),
    };
  }

  function soundForPlayer(sounds, characterId) {
    if (!sounds || sounds.enabled === false) return null;
    const own = sounds.players && sounds.players[characterId];
    if (own === 'none') return null;
    return resolveSpec(sounds, own || sounds.defaultSound);
  }

  // ---------------------------------------------------------------- Wiedergabe
  // getBytes(id) -> Promise<ArrayBuffer> (nur für eigene Dateien); ctxFactory() -> AudioContext
  function createEngine({ getBytes = null, ctxFactory = () => new (self.AudioContext || self.webkitAudioContext)(), setTimer = setTimeout } = {}) {
    let ctx = null;
    const buffers = new Map();      // id -> Promise<AudioBuffer>
    const active = new Map();       // key -> { id, master, sources, start }
    let noise = null;
    let limiter = null;
    let seq = 0;

    // Begrenzer vor den Lautsprechern: mehrere Sounds gleichzeitig / Lautstärke über 100 % übersteuern nicht
    function out(c) {
      if (limiter && limiter.ctx === c) return limiter.node;
      let node = c.destination;
      if (c.createDynamicsCompressor) {
        const d = c.createDynamicsCompressor();
        d.threshold.value = -4; d.knee.value = 0; d.ratio.value = 20; d.attack.value = 0.003; d.release.value = 0.12;
        d.connect(c.destination);
        node = d;
      }
      limiter = { ctx: c, node };
      return node;
    }

    function getCtx() {
      if (!ctx) ctx = ctxFactory();
      if (ctx.state === 'suspended' && ctx.resume) { try { const r = ctx.resume(); if (r && r.catch) r.catch(() => {}); } catch (_) { /* egal */ } }
      return ctx;
    }

    function noiseBuffer(c) {
      if (noise && noise.ctx === c) return noise.buf;
      const len = Math.floor(c.sampleRate * 0.5);
      const buf = c.createBuffer(1, len, c.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      noise = { ctx: c, buf };
      return buf;
    }

    function loadBuffer(id) {
      if (!buffers.has(id)) {
        if (!getBytes) return Promise.reject(new Error('Keine Datenquelle für eigene Sounds'));
        const c = getCtx();
        const p = Promise.resolve(getBytes(id)).then(ab => new Promise((res, rej) => {
          const r = c.decodeAudioData(ab, res, rej);
          if (r && r.then) r.then(res, rej);
        }));
        p.catch(() => buffers.delete(id));
        buffers.set(id, p);
      }
      return buffers.get(id);
    }

    function forget(id) { buffers.delete(id); }

    // einen Ton einplanen; out = Ziel-Knoten, cutAt = harte Obergrenze (Sekunden auf der Audio-Uhr)
    function scheduleNote(c, out, t0, n, cutAt, sources) {
      const ts = t0 + n.t;
      if (ts >= cutAt) return;
      const te = Math.min(ts + n.d, cutAt);
      const g = c.createGain();
      g.connect(out);
      const a = 0.006;
      g.gain.setValueAtTime(0.0001, ts);
      g.gain.linearRampToValueAtTime(n.g, ts + a);
      if (n.shape === 'hold') {
        g.gain.setValueAtTime(n.g, Math.max(ts + a, te - 0.03));
        g.gain.linearRampToValueAtTime(0.0001, te);
      } else {
        g.gain.exponentialRampToValueAtTime(0.0001, Math.max(ts + a + 0.001, te));
      }
      let src;
      if (n.noise) {
        src = c.createBufferSource();
        src.buffer = noiseBuffer(c);
        src.loop = true;
        const f = c.createBiquadFilter();
        f.type = 'bandpass'; f.frequency.value = n.f; f.Q.value = n.q || 1;
        src.connect(f); f.connect(g);
      } else {
        src = c.createOscillator();
        src.type = n.type;
        src.frequency.setValueAtTime(n.f, ts);
        if (n.f2) src.frequency.exponentialRampToValueAtTime(n.f2, ts + n.d);
        src.connect(g);
      }
      src.start(ts);
      src.stop(te + 0.03);
      sources.push(src);
    }

    function stop(key, fade = 0.04) {
      const e = active.get(key);
      if (!e) return false;
      active.delete(key);
      e.cancelled = true;
      if (e.master) {
        const c = ctx, now = c.currentTime;
        try {
          e.master.gain.cancelScheduledValues(now);
          e.master.gain.setValueAtTime(e.master.gain.value, now);
          e.master.gain.linearRampToValueAtTime(0, now + fade);
        } catch (_) { /* egal */ }
        setTimer(() => { for (const s of e.sources) { try { s.stop(); } catch (_) { /* schon beendet */ } } try { e.master.disconnect(); } catch (_) { /* egal */ } }, (fade + 0.05) * 1000);
      }
      return true;
    }

    function stopAll() { for (const k of [...active.keys()]) stop(k); }

    // key: z. B. Charakter-ID (ein Spieler hat höchstens einen laufenden Sound) – spec siehe resolveSpec
    async function play(key, spec) {
      if (!spec) return null;
      stop(key, 0.01);
      const mine = { id: spec.id, master: null, sources: [], cancelled: false, n: ++seq };
      active.set(key, mine);
      // Platz schaffen: älteste Sounds beenden
      while (active.size > (spec.maxParallel || 4)) {
        const oldest = [...active.entries()].filter(([k]) => k !== key).sort((a, b) => a[1].n - b[1].n)[0];
        if (!oldest) break;
        stop(oldest[0], 0.03);
      }
      const c = getCtx();
      let buf = null, natural;
      if (spec.kind === 'custom') {
        try { buf = await loadBuffer(spec.id); } catch (e) { if (active.get(key) === mine) active.delete(key); throw e; }
        if (mine.cancelled) return null;
        natural = buf.duration;
      } else {
        const def = builtinById(spec.id);
        if (!def) { active.delete(key); return null; }
        natural = naturalDuration(def);
      }
      const dur = spec.seconds > 0 ? Math.min(natural, spec.seconds) : natural;
      const gap = (spec.gapMs || 0) / 1000;
      const repeats = Math.max(1, spec.repeats || 1);
      const master = c.createGain();
      master.gain.value = Math.max(0, spec.volume);
      master.connect(out(c));
      mine.master = master;
      const start = c.currentTime + 0.03;
      for (let r = 0; r < repeats; r++) {
        const t0 = start + r * (dur + gap);
        const cut = c.createGain();             // pro Wiederholung: weiches Ausblenden am Ende, falls gekürzt
        cut.connect(master);
        if (dur < natural - 0.001) {
          cut.gain.setValueAtTime(1, t0);
          cut.gain.setValueAtTime(1, Math.max(t0, t0 + dur - 0.06));
          cut.gain.linearRampToValueAtTime(0, t0 + dur);
        }
        if (buf) {
          const s = c.createBufferSource();
          s.buffer = buf;
          s.connect(cut);
          s.start(t0);
          s.stop(t0 + dur + 0.03);
          mine.sources.push(s);
        } else {
          for (const n of builtinById(spec.id).notes) scheduleNote(c, cut, t0, n, t0 + dur, mine.sources);
        }
      }
      const total = repeats * dur + (repeats - 1) * gap;
      mine.total = total;
      setTimer(() => { if (active.get(key) === mine) { active.delete(key); try { master.disconnect(); } catch (_) { /* egal */ } } }, (total + 0.3) * 1000);
      return { duration: total, natural, repeats };
    }

    return { play, stop, stopAll, loadBuffer, forget, activeKeys: () => [...active.keys()] };
  }

  return { DEFAULTS, LIMITS, BUILTIN, builtinById, naturalDuration, clampSetting, settingsOf, resolveSpec, soundForPlayer, createEngine };
});
