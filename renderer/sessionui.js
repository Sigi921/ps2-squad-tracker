// Session-Statistik (eigenes Fenster): Einzelstatistik mit Kill-/Todes-Log und Team-Übersicht.
(function () {
  'use strict';

  const CLASS_DE = { medic: 'Medic', heavy: 'Heavy', engineer: 'Ingenieur', infiltrator: 'Infiltrator', lightassault: 'Light Assault', max: 'MAX', unknown: '?' };
  const FACTION = { 1: '#a45bd6', 2: '#2f7fe0', 3: '#d94444', 4: '#9aa3b5' };
  const TIME_SRC = { login: 'Login erkannt', track: 'seit Tool-Start' };
  const HOT_KD = 2.5;     // ab diesem lebenslangen K/D gilt ein Gegner als „stark“
  const C4 = /\bC-?4\b/i;
  const SES = { api: null, view: null, tab: 'one', sort: { key: 'kills', dir: -1 }, logFilter: 'all', armed: false, armTimer: null, timer: null, clock: null, pin: false };

  const TIP = {
    kd: 'K/D = Kills ÷ Tode (Deaths).',
    rkd: 'Echte K/D = Kills ÷ (Tode − Belebt). Tode, nach denen du wiederbelebt wurdest, zählen nicht als echter Verlust. Ist der Nenner 0 oder kleiner, wird einfach die Zahl der Kills angezeigt.',
    krd: 'K+R/D = (Kills + selbst durchgeführte Revives) ÷ Tode. Wiederbeleben zählt hier als Beitrag wie ein Kill. Bei 0 Toden wird die Summe aus Kills und Revives angezeigt.',
  };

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

  // ---- Zahlen
  const f1 = n => (isFinite(n) ? n : 0).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const f2 = n => (isFinite(n) ? n : 0).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const f0 = n => Math.round(isFinite(n) ? n : 0).toLocaleString('de-DE');
  const pct = n => Math.round((isFinite(n) ? n : 0) * 100) + ' %';
  function dur(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    const mm = String(m).padStart(2, '0'), rr = String(r).padStart(2, '0');
    return h ? `${h}:${mm}:${rr}` : `${m}:${rr}`;
  }
  const dateDe = ts => new Date(ts).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const timeDe = ts => new Date(ts).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const nowAdj = () => SES.view.now + (Date.now() - SES.view.at);

  // Ältere Stände haben nicht alle Felder
  function norm(p) {
    return { ...p, weapons: Array.isArray(p.weapons) ? p.weapons : [], log: Array.isArray(p.log) ? p.log : [], xpBy: p.xpBy || {}, byClass: p.byClass || {}, heals: p.heals || 0 };
  }

  // Spielzeit nur, solange der Charakter eingeloggt ist
  function activeMs(p, endAt) {
    if (p.playedMs === undefined && p.since) return Math.max(0, endAt - p.since);
    return Math.max(0, (p.playedMs || 0) + (p.online && p.loginAt ? endAt - p.loginAt : 0));
  }
  const ratio = (num, den) => (den > 0 ? num / den : num);
  const realKd = (k, d, rev) => ratio(k, (d || 0) - (rev || 0));       // Kills / (Tode − Belebt), Nenner ≤ 0 -> Kills
  const krd = (k, r, d) => ratio((k || 0) + (r || 0), d || 0);          // (Kills + Revives) / Tode
  const c4Kills = p => p.weapons.reduce((n, w) => n + (w.name && C4.test(w.name) ? w.kills : 0), 0);
  function derive(p, endAt) {
    const ms = activeMs(p, endAt), mins = ms / 60000;
    return {
      ms, mins, kd: ratio(p.kills, p.deaths), rkd: realKd(p.kills, p.deaths, p.revived), krd: krd(p.kills, p.revives, p.deaths),
      hsr: p.kills ? p.headshots / p.kills : 0, kpm: mins > 0 ? p.kills / mins : 0, xph: mins > 0 ? p.xp / (mins / 60) : 0, c4: c4Kills(p),
    };
  }
  function totals(snap, endAt) {
    const t = { kills: 0, deaths: 0, headshots: 0, teamkills: 0, revives: 0, revived: 0, heals: 0, xp: 0, c4: 0, ms: 0, byClass: {} };
    for (const p of snap.players) {
      for (const k of ['kills', 'deaths', 'headshots', 'teamkills', 'revives', 'revived', 'heals', 'xp']) t[k] += p[k] || 0;
      t.c4 += c4Kills(p); t.ms += activeMs(p, endAt);
      for (const [c, n] of Object.entries(p.byClass)) t.byClass[c] = (t.byClass[c] || 0) + n;
    }
    t.kd = ratio(t.kills, t.deaths);
    t.rkd = realKd(t.kills, t.deaths, t.revived);
    t.krd = krd(t.kills, t.revives, t.deaths);
    t.hsr = t.kills ? t.headshots / t.kills : 0;
    return t;
  }
  const prepare = snap => ({ ...snap, players: snap.players.map(norm), opp: snap.opp || {}, wn: snap.wn || {} });
  const card = (label, val, tip) => el('div', { class: 'ses-card', title: tip || '' }, el('div', { class: 'ses-val' }, val), el('div', { class: 'ses-lbl' }, label));

  // ---- Team-Tabelle
  const COLS = [
    { key: 'name', label: 'Spieler', get: p => p.name.toLowerCase(), left: true },
    { key: 'mins', label: 'Zeit', get: (p, d) => d.ms, show: (p, d) => dur(d.ms), tip: 'Spielzeit: ab dem Login-Event, bzw. ab Tool-Start, wenn der Spieler schon online war' },
    { key: 'kills', label: 'K', get: p => p.kills, show: p => f0(p.kills), tip: 'Kills' },
    { key: 'deaths', label: 'D', get: p => p.deaths, show: p => f0(p.deaths), tip: 'Deaths (Tode)' },
    { key: 'kd', label: 'K/D', get: (p, d) => d.kd, show: (p, d) => f2(d.kd), tip: TIP.kd },
    { key: 'rkd', label: 'Echte K/D', get: (p, d) => d.rkd, show: (p, d) => f2(d.rkd), tip: TIP.rkd },
    { key: 'krd', label: 'K+R/D', get: (p, d) => d.krd, show: (p, d) => f2(d.krd), tip: TIP.krd },
    { key: 'hsr', label: 'HS %', get: (p, d) => d.hsr, show: (p, d) => pct(d.hsr), tip: 'Anteil Headshot-Kills' },
    { key: 'kpm', label: 'K/min', get: (p, d) => d.kpm, show: (p, d) => (d.mins < 1 ? '–' : f1(d.kpm)), tip: 'Kills pro Minute Spielzeit' },
    { key: 'bestStreak', label: 'Serie', get: p => p.bestStreak, show: p => f0(p.bestStreak), tip: 'Längste Killserie ohne Tod' },
    { key: 'heals', label: 'Heals', get: p => p.heals, show: p => f0(p.heals), tip: 'Heilungen (Heal-XP)' },
    { key: 'revives', label: 'Revives', get: p => p.revives, show: p => f0(p.revives), tip: 'Selbst wiederbelebt' },
    { key: 'revived', label: 'Belebt', get: p => p.revived, show: p => f0(p.revived), tip: 'Wie oft wiederbelebt worden' },
    { key: 'c4', label: 'C4', get: (p, d) => d.c4, show: (p, d) => f0(d.c4), tip: 'Kills mit C4' },
    { key: 'xp', label: 'XP', get: p => p.xp, show: p => f0(p.xp), tip: 'Erfahrungspunkte gesamt' },
    { key: 'xph', label: 'XP/h', get: (p, d) => d.xph, show: (p, d) => (d.mins < 1 ? '–' : f0(d.xph)), tip: 'XP pro Stunde Spielzeit' },
  ];

  function renderTeam(parent, snap, endAt) {
    const players = snap.players;
    const t = totals(snap, endAt);
    parent.append(el('div', { class: 'ses-cards' },
      card('Dauer', el('span', { id: 'sesDur' }, dur(endAt - snap.startedAt)), 'Seit dem letzten Reset'),
      card('Kills', f0(t.kills)), card('Tode', f0(t.deaths)),
      card('K/D', f2(t.kd), TIP.kd), card('Echte K/D', f2(t.rkd), TIP.rkd), card('K+R/D', f2(t.krd), TIP.krd),
      card('HS %', pct(t.hsr)), card('Heals', f0(t.heals)), card('Revives', f0(t.revives)), card('C4-Kills', f0(t.c4)), card('XP', f0(t.xp))));

    if (!players.length) {
      parent.append(el('div', { class: 'empty', style: 'margin:12px 0' }, 'Noch niemand aus deiner Liste online. Sobald jemand online ist oder sich einloggt, wird er hier mitgezählt.'));
      return;
    }
    const rows = players.map(p => ({ p, d: derive(p, endAt) }));
    const col = COLS.find(c => c.key === SES.sort.key) || COLS[2];
    rows.sort((a, b) => {
      const x = col.get(a.p, a.d), y = col.get(b.p, b.d);
      return (x < y ? -1 : x > y ? 1 : a.p.name.localeCompare(b.p.name, 'de')) * SES.sort.dir;
    });
    const showTk = t.teamkills > 0;
    const head = el('tr', {}, ...COLS.map(c => el('th', {
      class: (c.left ? 'l ' : '') + (SES.sort.key === c.key ? 'on' : ''), title: c.tip || '',
      onclick: () => { SES.sort = SES.sort.key === c.key ? { key: c.key, dir: -SES.sort.dir } : { key: c.key, dir: c.key === 'name' ? 1 : -1 }; render(); },
    }, c.label + (SES.sort.key === c.key ? (SES.sort.dir < 0 ? ' ▼' : ' ▲') : ''))), showTk ? el('th', { title: 'Teamkills' }, 'TK') : null);
    const body = rows.map(({ p, d }) => el('tr', { class: p.online ? '' : 'off', 'data-player': p.id, title: p.online ? '' : 'Offline' },
      ...COLS.map(c => c.key === 'name'
        ? el('td', { class: 'l' }, el('span', { class: 'fac', style: 'margin-right:8px;background:' + (FACTION[p.faction] || '#888') }),
          p.id === snap.selfId
            ? el('a', { class: 'plink', href: '#', title: 'Zu deiner Einzelstatistik', onclick: e => { e.preventDefault(); SES.tab = 'one'; render(); } }, p.name + ' (du)')
            : p.name)
        : el('td', {}, c.show(p, d))),
      showTk ? el('td', {}, f0(p.teamkills)) : null));
    const sum = el('tr', { class: 'sum' },
      ...COLS.map(c => {
        const v = { name: 'Gruppe', kills: f0(t.kills), deaths: f0(t.deaths), kd: f2(t.kd), rkd: f2(t.rkd), krd: f2(t.krd), hsr: pct(t.hsr), heals: f0(t.heals), revives: f0(t.revives), revived: f0(t.revived), c4: f0(t.c4), xp: f0(t.xp) }[c.key];
        return el('td', { class: c.left ? 'l' : '' }, v === undefined ? '' : v);
      }), showTk ? el('td', {}, f0(t.teamkills)) : null);
    parent.append(el('div', { class: 'ses-scroll' }, el('table', { class: 'ses-table' }, el('thead', {}, head), el('tbody', {}, ...body, sum))));
    parent.append(el('div', { class: 'hint' }, 'Tipp: Mit der Maus über die Spaltenköpfe fahren erklärt, wie „Echte K/D“ und „K+R/D“ berechnet werden. Ein Klick sortiert.'));

    if (t.kills === 0 && t.deaths >= 5) {
      parent.append(el('div', { class: 'hint err', style: 'margin-top:8px' },
        'Es sind schon mehrere Tode gezählt, aber noch kein einziger Kill. Falls ihr Kills hattet, liefert Census sie nicht an – dann schick mir kurz Bescheid.'));
    }
    const cls = Object.entries(t.byClass).sort((a, b) => b[1] - a[1]);
    if (cls.length) {
      parent.append(el('h4', { class: 'ses-h' }, 'Tode nach Klasse'),
        el('div', { class: 'chips' }, ...cls.map(([c, n]) => el('span', { class: 'chip' }, `${CLASS_DE[c] || c}: ${n}`))));
    }
    weaponTable(parent, 'Top-Waffen (Kills)', snap.weapons);
  }

  function weaponTable(parent, title, list) {
    const w = [...list].sort((a, b) => b.kills - a.kills).slice(0, 10);
    if (!w.length) return;
    parent.append(el('h4', { class: 'ses-h' }, title),
      el('table', { class: 'ses-table ses-weap' }, el('thead', {}, el('tr', {}, el('th', { class: 'l' }, 'Waffe'), el('th', {}, 'Kills'), el('th', {}, 'HS %'))),
        el('tbody', {}, ...w.map(x => el('tr', { class: x.name && C4.test(x.name) ? 'c4' : '' }, el('td', { class: 'l' }, x.name || 'Waffe ' + x.id + ' …'), el('td', {}, f0(x.kills)), el('td', {}, pct(x.kills ? x.hs / x.kills : 0)))))));
  }

  // ---- Einzelstatistik
  function oppLabel(snap, id) {
    const o = snap.opp[id];
    if (!o) return { text: '…', kd: null, tip: 'Wird nachgeladen' };
    if (!o.name) return { text: '?', kd: null, tip: 'Nicht gefunden' };
    const hasKd = o.kills !== undefined && o.deaths !== undefined;
    const kd = hasKd ? ratio(o.kills, o.deaths) : null;
    return {
      text: (o.tag ? `[${o.tag}] ` : '') + o.name, kd, faction: o.faction,
      tip: hasKd ? `${f0(o.kills)} Kills / ${f0(o.deaths)} Tode (lebenslang)` : 'K/D nicht verfügbar',
    };
  }

  function topList(snap, log, type) {
    const n = {};
    for (const e of log) if (e.type === type && e.other) n[e.other] = (n[e.other] || 0) + 1;
    return Object.entries(n).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id, c]) => `${oppLabel(snap, id).text} ×${c}`);
  }
  function avgKd(snap, log, type) {
    const v = log.filter(e => e.type === type && e.other).map(e => oppLabel(snap, e.other).kd).filter(x => x !== null);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  }

  function renderPlayer(parent, snap, endAt) {
    const p = snap.selfId && snap.players.find(x => x.id === snap.selfId);
    if (!p) {
      parent.append(el('div', { class: 'empty', style: 'margin:12px 0;line-height:1.6' },
        'Dein Charakter ist noch nicht bekannt. Trage im Hauptfenster unter „Dein Charakter“ deinen Namen ein und lade das Outfit – dann wird dein Charakter automatisch mitgezählt (ohne Toast für dich selbst).'));
      return;
    }
    const left = el('div', { class: 'ses-left' });
    const right = el('div', { class: 'ses-right' });
    parent.append(el('div', { class: 'ses-one' }, left, right));

    // ---- links: alle Zahlen gebündelt
    left.append(el('div', { class: 'ses-who' }, el('span', { class: 'fac', style: 'margin-right:8px;background:' + (FACTION[p.faction] || '#888') }), el('b', {}, p.name), el('span', { class: 'tag', style: 'margin-left:10px' }, 'dein Charakter')));
    const d = derive(p, endAt);
    const state = (p.online ? `Online seit ${timeDe(p.loginAt)} · ${TIME_SRC[p.timeSrc] || ''}`
      : 'Offline – die Zeit läuft beim nächsten Login weiter') + ` · gezählt seit ${timeDe(snap.startedAt)} (Tool-Start bzw. Reset)`;
    left.append(el('div', { class: 'hint', style: 'margin:0 0 10px' }, state));
    const timeVal = el('span', { id: 'sesPDur', 'data-base': p.playedMs || 0, 'data-t0': p.online && p.loginAt ? p.loginAt : '' }, dur(d.ms));
    left.append(el('div', { class: 'ses-cards' },
      card('Spielzeit', timeVal, 'Ab dem Login-Event deines Charakters; war er beim Tool-Start schon online, ab Tool-Start'),
      card('Kills', f0(p.kills)), card('Tode', f0(p.deaths)),
      card('K/D', f2(d.kd), TIP.kd), card('Echte K/D', f2(d.rkd), TIP.rkd), card('K+R/D', f2(d.krd), TIP.krd),
      card('HS %', pct(d.hsr), 'Anteil Headshot-Kills'), card('Killserie', f0(p.bestStreak), 'Längste Serie ohne Tod'),
      card('Heals', f0(p.heals)), card('Revives', f0(p.revives), 'Selbst wiederbelebt'), card('Belebt', f0(p.revived), 'Wie oft du wiederbelebt wurdest'),
      card('C4-Kills', f0(d.c4)), card('XP', f0(p.xp)), card('XP/h', d.mins < 1 ? '–' : f0(d.xph)), card('K/min', d.mins < 1 ? '–' : f1(d.kpm))));
    if (p.teamkills || p.suicides) {
      left.append(el('div', { class: 'hint', style: 'margin:-4px 0 8px' },
        [p.teamkills ? `${f0(p.teamkills)} Teamkill(s)` : null, p.suicides ? `${f0(p.suicides)}× Selbstmord/Umwelt` : null].filter(Boolean).join(' · ')));
    }
    const xs = Object.entries(p.xpBy).map(([id, v]) => ({ id, ...v })).sort((a, b) => b.xp - a.xp).slice(0, 12);
    if (xs.length) {
      left.append(el('h4', { class: 'ses-h' }, 'Aktionen (XP-Quellen)'),
        el('table', { class: 'ses-table ses-weap' }, el('thead', {}, el('tr', {}, el('th', { class: 'l' }, 'Aktion'), el('th', {}, 'Anzahl'), el('th', {}, 'XP'))),
          el('tbody', {}, ...xs.map(x => el('tr', {}, el('td', { class: 'l' }, x.name || 'XP ' + x.id + ' …'), el('td', {}, f0(x.n)), el('td', {}, f0(x.xp)))))));
    }
    weaponTable(left, 'Waffen', p.weapons);

    // ---- rechts: Log
    const kills = p.log.filter(e => e.type === 'kill'), deaths = p.log.filter(e => e.type === 'death' || e.type === 'suicide');
    right.append(el('h4', { class: 'ses-h' }, 'Kill- & Todes-Log'));
    const filters = [['all', 'Alle'], ['kill', 'Kills'], ['death', 'Tode']];
    right.append(el('div', { class: 'chips', style: 'margin-bottom:8px' }, ...filters.map(([k, l]) =>
      el('button', { class: 'logf' + (SES.logFilter === k ? ' on' : ''), 'data-f': k, onclick: () => { SES.logFilter = k; render(); } },
        `${l} (${k === 'all' ? p.log.length : k === 'kill' ? kills.length : deaths.length})`))));
    const list = p.log.filter(e => SES.logFilter === 'all' || (SES.logFilter === 'kill' ? e.type === 'kill' : e.type === 'death' || e.type === 'suicide')).slice().reverse();
    if (!list.length) right.append(el('div', { class: 'empty' }, 'Noch keine Einträge.'));
    else {
      const wname = id => snap.wn[id] || (p.weapons.find(x => x.id === id) || {}).name || null;
      const TYPE = { kill: ['⚔ Kill', 'k'], death: ['☠ Tod', 'd'], teamkill: ['⚠ Teamkill', 't'], suicide: ['💥 Selbst/Umwelt', 's'] };
      const rows = list.map(e => {
        const o = e.other ? oppLabel(snap, e.other) : null;
        const [lbl, cl] = TYPE[e.type] || TYPE.death;
        const hot = o && o.kd !== null && o.kd >= HOT_KD;
        return el('tr', { class: 'log-' + cl },
          el('td', { class: 'l' }, timeDe(e.ts)), el('td', { class: 'l' }, lbl + (e.tk ? ' (TK)' : '')),
          el('td', { class: 'l' }, o ? el('span', {}, o.faction ? el('span', { class: 'fac', style: 'margin-right:6px;background:' + (FACTION[o.faction] || '#888') }) : null, o.text) : '–'),
          el('td', { class: 'l' }, e.otherCls ? CLASS_DE[e.otherCls] || e.otherCls : '–'),
          el('td', { class: 'l' }, e.weapon ? (wname(e.weapon) || 'Waffe ' + e.weapon + ' …') : '–', e.veh ? ' 🚗' : ''),
          el('td', {}, e.hs ? '💀' : ''),
          el('td', { class: hot ? 'hot' : '', title: o ? o.tip : '' }, o && o.kd !== null ? f1(o.kd) : (o ? o.text === '…' ? '…' : '–' : '')));
      });
      right.append(el('div', { class: 'ses-logbox' }, el('table', { class: 'ses-table ses-log' },
        el('thead', {}, el('tr', {}, ...[['Zeit', 1], ['Ereignis', 1], ['Gegner', 1], ['Klasse', 1], ['Waffe', 1], ['HS', 0], ['Gegner K/D', 0]].map(([l, left]) => el('th', { class: left ? 'l' : '', style: 'cursor:default' }, l)))),
        el('tbody', {}, ...rows))));
      right.append(el('div', { class: 'hint' }, `Gegner K/D = lebenslange Kills pro Tod des Gegners (Census). Ab ${HOT_KD} wird er rot markiert. Namen und K/D werden im Hintergrund nachgeladen, das dauert einen Moment. Das Log zeigt die letzten ${p.log.length >= 150 ? 150 : p.log.length} Ereignisse.`));
    }

    // ---- ganz unten: Meist getötet
    if (p.log.length) {
      const kKd = avgKd(snap, p.log, 'kill'), dKd = avgKd(snap, p.log, 'death');
      const nem = topList(snap, p.log, 'death'), vic = topList(snap, p.log, 'kill');
      parent.append(el('div', { class: 'ses-two' },
        el('div', { class: 'ses-box' }, el('div', { class: 'ses-lbl' }, 'Meist getötet von'), el('div', {}, nem.length ? nem.join(' · ') : '–'),
          el('div', { class: 'tag', style: 'margin-top:4px' }, dKd === null ? 'Ø K/D deiner Killer: noch unbekannt' : `Ø K/D deiner Killer: ${f1(dKd)}`)),
        el('div', { class: 'ses-box' }, el('div', { class: 'ses-lbl' }, 'Meist getötet'), el('div', {}, vic.length ? vic.join(' · ') : '–'),
          el('div', { class: 'tag', style: 'margin-top:4px' }, kKd === null ? 'Ø K/D deiner Opfer: noch unbekannt' : `Ø K/D deiner Opfer: ${f1(kKd)}`))));
    }
  }

  // ---- Seite
  function build(root) {
    if ($('sesBody')) return;
    root.append(
      el('div', { class: 'ses-head' },
        el('h1', {}, '📊 Session-Statistik'),
        el('div', { class: 'tabs' },
          el('button', { id: 'sesTabOne', onclick: () => { SES.tab = 'one'; render(); } }, 'Einzeln'),
          el('button', { id: 'sesTabCur', onclick: () => { SES.tab = 'cur'; render(); } }, 'Team')),
        el('span', { class: 'spacer' }),
        el('button', { id: 'sesPin', onclick: togglePin, title: 'Fenster immer im Vordergrund halten' }, '📌'),
        el('button', { id: 'sesCopy', onclick: copyText, title: 'Zusammenfassung als Text in die Zwischenablage (z. B. für Discord)' }, '📋 Kopieren'),
        el('button', { id: 'sesReset', onclick: resetClick, title: 'Setzt die Statistik auf null. Wer gerade online ist, zählt ab jetzt neu.' }, '⟲ Reset')),
      el('div', { id: 'sesBody', class: 'ses-main' }),
      el('div', { class: 'ses-foot' }, el('div', { id: 'sesNote', class: 'hint', style: 'display:none' }), el('div', { id: 'sesDiag', class: 'hint', title: 'Was Census liefert: Lücken in der Verbindung bedeuten fehlende Zahlen, verpasste Ereignisse werden nicht nachgeliefert.' })));
  }

  function note(text, bad) {
    const n = $('sesNote'); if (!n) return;
    n.textContent = text || ''; n.className = 'hint' + (bad ? ' err' : ''); n.style.display = text ? '' : 'none';
  }

  function setView(v) {
    SES.view = { ...v, at: Date.now(), current: prepare(v.current) };
    if (v.pin !== undefined) SES.pin = !!v.pin;
  }

  function tickClock() {
    if (!SES.view) return;
    const end = nowAdj();
    const d = $('sesDur'); if (d) d.textContent = dur(end - SES.view.current.startedAt);
    const p = $('sesPDur');
    if (p) { const t0 = Number(p.dataset.t0); p.textContent = dur(Number(p.dataset.base) + (t0 ? end - t0 : 0)); }
  }

  async function togglePin() {
    try { SES.pin = !!(await SES.api.invoke('session:pin', !SES.pin)); } catch (e) { note('Fehler: ' + e.message, true); }
    render();
  }

  function disarm() { SES.armed = false; clearTimeout(SES.armTimer); const b = $('sesReset'); if (b) { b.textContent = '⟲ Reset'; b.classList.remove('warn'); } }
  async function resetClick() {
    const b = $('sesReset');
    if (!SES.armed) {
      SES.armed = true; b.textContent = 'Wirklich zurücksetzen?'; b.classList.add('warn');
      SES.armTimer = setTimeout(disarm, 4000);
      return;
    }
    disarm();
    try { setView(await SES.api.invoke('session:reset')); render(); note('Zurückgesetzt. Wer gerade online ist, zählt ab jetzt neu.'); }
    catch (e) { note('Fehler: ' + e.message, true); }
  }

  function render() {
    const body = $('sesBody'); if (!body || !SES.view) return;
    $('sesTabOne').classList.toggle('on', SES.tab === 'one');
    $('sesTabCur').classList.toggle('on', SES.tab === 'cur');
    $('sesPin').classList.toggle('on', SES.pin);
    const keep = body.scrollTop;
    const lb = body.querySelector('.ses-logbox');
    const keepLog = lb ? lb.scrollTop : 0;
    body.textContent = '';
    const cur = SES.view.current, end = nowAdj();
    if (SES.tab === 'cur') {
      body.append(el('div', { class: 'hint', style: 'margin:0 0 10px' },
        `Läuft seit ${dateDe(cur.startedAt)}. Gezählt werden alle Spieler aus deiner Liste, die online sind – auch die, die du nicht angeklickt hast (Toasts und Sounds gibt es weiter nur für Angeklickte). Die Zeit läuft ab dem Login des Charakters, bzw. ab Tool-Start, wenn er schon online war. Beim Neustart des Programms läuft die Session innerhalb von 2 Stunden weiter.`));
      renderTeam(body, cur, end);
    } else renderPlayer(body, cur, end);
    body.scrollTop = keep;
    renderDiag();
    const nl = body.querySelector('.ses-logbox'); if (nl && keepLog) nl.scrollTop = keepLog;
  }

  function ago(ts) { if (!ts) return 'noch nie'; const s = Math.round((nowAdj() - ts) / 1000); return s < 90 ? `vor ${Math.max(0, s)} s` : `vor ${Math.round(s / 60)} min`; }
  function renderDiag() {
    const e = $('sesDiag'), d = SES.view && SES.view.diag;
    if (!e) return;
    if (!d) { e.textContent = ''; return; }
    const gap = d.drops || d.downMs > 5000;
    e.className = 'hint' + (!d.up || gap ? ' err' : '');
    e.textContent = `Census-Stream: ${d.up ? 'verbunden' : 'GETRENNT'} · Unterbrechungen seit Start/Reset: ${d.drops} (${Math.round(d.downMs / 1000)} s ohne Verbindung) · XP-Ereignisse: ${d.xpEvents}, zuletzt ${ago(d.lastXpAt)} · ${d.counted} Spieler abonniert`
      + (gap ? ' – in diesen Lücken fehlen Zahlen (z. B. XP).' : '');
  }

  // ---- Kopieren
  function summaryText(snap, end) {
    const t = totals(snap, end);
    const lines = [`Session ${dateDe(snap.startedAt)} · ${dur(end - snap.startedAt)}`,
      `Gruppe: ${f0(t.kills)} K / ${f0(t.deaths)} D (K/D ${f2(t.kd)} · echte K/D ${f2(t.rkd)} · K+R/D ${f2(t.krd)}) · HS ${pct(t.hsr)} · ${f0(t.heals)} Heals · ${f0(t.revives)} Revives · ${f0(t.c4)} C4 · ${f0(t.xp)} XP`];
    for (const p of [...snap.players].sort((a, b) => b.kills - a.kills)) {
      const d = derive(p, end);
      lines.push(`${p.name}: ${f0(p.kills)} K / ${f0(p.deaths)} D (${f2(d.kd)} · echt ${f2(d.rkd)} · K+R ${f2(d.krd)}) · HS ${pct(d.hsr)} · ${f0(p.heals)} Heals · ${f0(p.revives)} Revives · ${f0(d.c4)} C4 · ${f0(p.xp)} XP`);
    }
    return lines.join('\n');
  }
  function playerText(snap, p, end) {
    const d = derive(p, end);
    const lines = [`${p.name} · Spielzeit ${dur(d.ms)}`,
      `${f0(p.kills)} K / ${f0(p.deaths)} D (K/D ${f2(d.kd)} · echte K/D ${f2(d.rkd)} · K+R/D ${f2(d.krd)}) · HS ${pct(d.hsr)} · Serie ${f0(p.bestStreak)} · ${f0(p.heals)} Heals · ${f0(p.revives)} Revives · ${f0(p.revived)}× belebt · ${f0(d.c4)} C4 · ${f0(p.xp)} XP`];
    for (const e of p.log.slice(-15).reverse()) {
      const o = e.other ? oppLabel(snap, e.other) : null;
      lines.push(`${timeDe(e.ts)} ${e.type === 'kill' ? 'Kill' : e.type === 'death' ? 'Tod' : e.type === 'teamkill' ? 'Teamkill' : 'Selbst'}${o ? ' ' + o.text + (o.kd !== null ? ` (K/D ${f1(o.kd)})` : '') : ''}`);
    }
    return lines.join('\n');
  }
  async function copyText() {
    if (!SES.view) return;
    const snap = SES.view.current, end = nowAdj();
    const me = snap.players.find(p => p.id === snap.selfId);
    const text = SES.tab === 'one' && me ? playerText(snap, me, end) : summaryText(snap, end);
    try { await navigator.clipboard.writeText(text); note('Zusammenfassung kopiert.'); }
    catch (_) {
      const ta = el('textarea', { style: 'position:fixed;left:-999px' }); ta.value = text; document.body.append(ta); ta.select();
      try { document.execCommand('copy'); note('Zusammenfassung kopiert.'); } catch (e) { note('Kopieren nicht möglich.', true); }
      ta.remove();
    }
  }

  async function init({ api, root }) {
    SES.api = api;
    SES.tab = 'one';     // Einzelstatistik ist immer die Startansicht
    build(root || $('app'));
    api.on('session', v => { setView(v); render(); });
    try { setView(await api.invoke('session:get')); } catch (e) { note('Fehler: ' + e.message, true); }
    render();
    clearInterval(SES.timer); clearInterval(SES.clock);
    SES.timer = setInterval(render, 5000);      // Raten laufen mit der Zeit
    SES.clock = setInterval(tickClock, 1000);
  }

  window.SessionUI = { init, _state: SES, _summaryText: summaryText, _playerText: playerText };
})();
