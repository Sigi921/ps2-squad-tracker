'use strict';
// Session-Statistik für getrackte Spieler (Kills, Tode, Headshots, Heals, Revives, XP, Waffen, Kill-/Todes-Log) aus den Census-Events.
// Reine Logik ohne Electron -> testbar. Alle Zeiten in ms.

const { classOf } = require('./census');

const REVIVE_XP = new Set(['7', '53']);   // Revive, Squad-Revive
const HEAL_XP = new Set(['4', '51']);     // Heal Player, Squad Heal
const MAX_HISTORY = 30;
const LOG_MAX = 150;                      // Einträge im Kill-/Todes-Log pro Spieler
const LOG_MAX_HISTORY = 40;               // davon bleiben im Verlauf erhalten

const num = v => { const n = Number(v); return isFinite(n) ? n : 0; };
const flag = v => v === '1' || v === 1 || v === true;
const valid = id => id !== undefined && id !== null && id !== '' && String(id) !== '0';

function newPlayer(id, info, now) {
  return {
    id, name: info.name, faction: info.faction,
    tracking: false, online: false, loginAt: null, playedMs: 0, timeSrc: 'track',
    kills: 0, deaths: 0, headshots: 0, hsDeaths: 0, teamkills: 0, suicides: 0,
    streak: 0, bestStreak: 0, revives: 0, revived: 0, heals: 0, xp: 0,
    byClass: {}, xpBy: {}, weapons: {}, log: [],
  };
}

// Spielzeit: nur die Zeit, in der der Charakter eingeloggt ist
function activeMs(p, endAt) {
  if (p.playedMs === undefined && p.since) return Math.max(0, endAt - p.since);   // Stand aus Version 4.4.0
  return Math.max(0, (p.playedMs || 0) + (p.online && p.loginAt ? endAt - p.loginAt : 0));
}

class Session {
  constructor({ now = Date.now } = {}) {
    this.now = now;
    this.startedAt = now();
    this.updatedAt = this.startedAt;
    this.players = new Map();
    this.weapons = new Map();     // Gruppe: weaponId -> {kills, hs}
    this.tracked = new Map();
    this.selfId = null;           // dein eigener Charakter (Einzelstatistik)
  }

  setSelf(id) { this.selfId = id ? String(id) : null; }

  // Aktuell getrackte Spieler. onlineOf(id) -> true/false/undefined (Roster-Status), nur für neu hinzukommende.
  // Neu getrackt & online: Zeit läuft ab jetzt (später ggf. auf den echten Login korrigiert). Offline: Zeit startet beim Login-Event.
  setTracked(obj, onlineOf = null) {
    const now = this.now();
    this.tracked = new Map(Object.entries(obj || {}));
    for (const [id, info] of this.tracked) {
      let p = this.players.get(id);
      if (!p) { p = newPlayer(id, info, now); this.players.set(id, p); }
      p.name = info.name; p.faction = info.faction;
      if (!p.tracking) {
        p.tracking = true;
        const on = onlineOf ? onlineOf(id) : undefined;
        if (on !== false) { p.online = true; p.loginAt = now; p.timeSrc = 'track'; }
        else { p.online = false; p.loginAt = null; }
      }
    }
    for (const p of this.players.values()) {
      if (p.tracking && !this.tracked.has(p.id)) this._close(p, now, false);
    }
  }

  // Zeitintervall beenden (Logout oder nicht mehr verfolgt)
  _close(p, ts, keepTracking) {
    if (p.online && p.loginAt) p.playedMs += Math.max(0, ts - p.loginAt);
    p.online = false; p.loginAt = null;
    if (!keepTracking) p.tracking = false;
  }

  // Nach einer Roster-Aktualisierung: Spieler, deren Online-Zeit nur geraten ist (kein Login-Event gesehen), angleichen.
  syncOnline(onlineOf) {
    const now = this.now();
    let changed = false;
    for (const p of this.players.values()) {
      if (!p.tracking) continue;
      const on = onlineOf(p.id);
      if (on === true && !p.online && p.timeSrc === 'track') { p.online = true; p.loginAt = now; p.timeSrc = 'track'; changed = true; }
      else if (on === false && p.online && p.timeSrc === 'track') { this._close(p, now, true); changed = true; }
    }
    if (changed) this.updatedAt = now;
    return changed;
  }

  _p(id) { const p = this.players.get(id); return p && p.tracking ? p : null; }

  _ts(ev) { const t = Number(ev && ev.timestamp); return t > 0 ? t * 1000 : this.now(); }

  // true, wenn sich Zahlen geändert haben
  handle(ev) {
    if (!ev || !ev.event_name) return false;
    switch (ev.event_name) {
      case 'Death': return this._death(ev);
      case 'GainExperience': return this._xp(ev);
      case 'PlayerLogin': return this._login(ev);
      case 'PlayerLogout': return this._logout(ev);
      default: return false;
    }
  }

  _login(ev) {
    const p = this._p(String(ev.character_id));
    if (!p) return false;
    const ts = this._ts(ev);
    this._close(p, ts, true);                 // verpasstes Logout: laufendes Intervall schließen
    p.online = true; p.loginAt = ts; p.timeSrc = 'login';
    p.streak = 0;
    this.updatedAt = this.now();
    return true;
  }

  _logout(ev) {
    const p = this._p(String(ev.character_id));
    if (!p) return false;
    this._close(p, this._ts(ev), true);
    p.timeSrc = 'login';                       // ab jetzt zählen Events, nicht mehr die Roster-Vermutung
    this.updatedAt = this.now();
    return true;
  }

  _log(p, entry) {
    p.log.push(entry);
    if (p.log.length > LOG_MAX) p.log.splice(0, p.log.length - LOG_MAX);
  }

  _death(ev) {
    let changed = false;
    const ts = this._ts(ev);
    const victim = this._p(String(ev.character_id));
    const killerId = valid(ev.attacker_character_id) ? String(ev.attacker_character_id) : null;
    const self = !!killerId && killerId === String(ev.character_id);
    const hs = flag(ev.is_headshot);
    const veh = valid(ev.attacker_vehicle_id);
    const weapon = valid(ev.attacker_weapon_id) ? String(ev.attacker_weapon_id) : null;
    const sameTeam = valid(ev.team_id) && String(ev.team_id) === String(ev.attacker_team_id);

    if (victim) {
      victim.deaths++;
      if (hs) victim.hsDeaths++;
      const suicide = self || !killerId;
      if (suicide) victim.suicides++;
      victim.streak = 0;
      const cls = classOf(ev.character_loadout_id);
      victim.byClass[cls] = (victim.byClass[cls] || 0) + 1;
      this._log(victim, {
        ts, type: suicide ? 'suicide' : 'death', other: suicide ? null : killerId, otherCls: suicide ? null : classOf(ev.attacker_loadout_id),
        weapon, hs, veh, tk: !suicide && sameTeam, myCls: cls,
      });
      changed = true;
    }
    const killer = killerId && !self ? this._p(killerId) : null;
    if (killer) {
      if (sameTeam) {
        killer.teamkills++;
        this._log(killer, { ts, type: 'teamkill', other: String(ev.character_id), otherCls: classOf(ev.character_loadout_id), weapon, hs, veh, myCls: classOf(ev.attacker_loadout_id) });
      } else {
        killer.kills++;
        if (hs) killer.headshots++;
        killer.streak++;
        if (killer.streak > killer.bestStreak) killer.bestStreak = killer.streak;
        if (weapon) {
          const w = killer.weapons[weapon] || (killer.weapons[weapon] = { kills: 0, hs: 0 });
          w.kills++; if (hs) w.hs++;
          const g = this.weapons.get(weapon) || { kills: 0, hs: 0 };
          g.kills++; if (hs) g.hs++;
          this.weapons.set(weapon, g);
        }
        this._log(killer, { ts, type: 'kill', other: String(ev.character_id), otherCls: classOf(ev.character_loadout_id), weapon, hs, veh, myCls: classOf(ev.attacker_loadout_id) });
      }
      changed = true;
    }
    if (changed) this.updatedAt = this.now();
    return changed;
  }

  _xp(ev) {
    let changed = false;
    const id = String(ev.experience_id);
    const me = this._p(String(ev.character_id));
    if (me) {
      const amount = num(ev.amount);
      me.xp += amount;
      const x = me.xpBy[id] || (me.xpBy[id] = { n: 0, xp: 0 });
      x.n++; x.xp += amount;
      if (REVIVE_XP.has(id)) me.revives++;
      if (HEAL_XP.has(id)) me.heals++;
      changed = true;
    }
    if (REVIVE_XP.has(id)) {
      const other = valid(ev.other_id) ? this._p(String(ev.other_id)) : null;
      if (other) { other.revived++; changed = true; }
    }
    if (changed) this.updatedAt = this.now();
    return changed;
  }

  isEmpty() {
    for (const p of this.players.values()) if (p.kills || p.deaths || p.xp || p.revives || p.revived || p.teamkills) return false;
    return true;
  }

  // Waffen, die in Kills oder im Log (auch Todesursachen) vorkommen
  weaponIds() {
    const ids = new Set(this.weapons.keys());
    for (const p of this.players.values()) for (const e of p.log) if (e.weapon) ids.add(e.weapon);
    return [...ids];
  }

  xpIds() {
    const ids = new Set();
    for (const p of this.players.values()) for (const id of Object.keys(p.xpBy)) ids.add(id);
    return [...ids];
  }

  // Gegner aus den Logs (neueste zuerst)
  opponentIds() {
    const entries = [];
    for (const p of this.players.values()) for (const e of p.log) if (e.other) entries.push(e);
    entries.sort((a, b) => b.ts - a.ts);
    return [...new Set(entries.map(e => e.other))];
  }

  // names: Waffennamen, xpNames: XP-Arten, opp: Gegnerinfos. Nur die im Log vorkommenden Gegner werden mitgegeben.
  snapshot({ names = {}, xpNames = {}, opp = {}, logMax = LOG_MAX } = {}) {
    const now = this.now();
    const usedOpp = {};
    const players = [...this.players.values()].map(p => {
      const log = p.log.slice(-logMax);
      for (const e of log) if (e.other && opp[e.other]) usedOpp[e.other] = opp[e.other];
      return {
        ...p, byClass: { ...p.byClass }, active: p.tracking,
        xpBy: Object.fromEntries(Object.entries(p.xpBy).map(([id, v]) => [id, { ...v, name: xpNames[id] || null }])),
        weapons: Object.entries(p.weapons).map(([id, w]) => ({ id, name: names[id] || null, kills: w.kills, hs: w.hs })),
        log: log.map(e => ({ ...e })),
      };
    });
    const wn = {};
    for (const id of this.weaponIds()) if (names[id]) wn[id] = names[id];
    return {
      v: 2, startedAt: this.startedAt, updatedAt: this.updatedAt, takenAt: now, selfId: this.selfId,
      players, wn,
      weapons: [...this.weapons.entries()].map(([id, w]) => ({ id, name: names[id] || null, kills: w.kills, hs: w.hs })),
      opp: usedOpp,
    };
  }

  // Aus gespeichertem Stand wiederherstellen. Die laufende Zeit bis zum Speichern bleibt erhalten; danach ist niemand "online",
  // bis setTracked() die Spieler (laut Roster online) wieder aufnimmt.
  static restore(snap, opts) {
    const s = new Session(opts);
    if (!snap || (snap.v !== 2 && snap.v !== 1)) return s;
    s.startedAt = num(snap.startedAt) || s.startedAt;
    s.updatedAt = num(snap.updatedAt) || s.startedAt;
    const saved = num(snap.takenAt) || s.updatedAt;
    s.selfId = snap.selfId ? String(snap.selfId) : null;
    for (const p of snap.players || []) {
      if (!p || !p.id) continue;
      const q = newPlayer(String(p.id), { name: String(p.name || '?'), faction: num(p.faction) }, s.startedAt);
      q.tracking = false;
      for (const k of ['kills', 'deaths', 'headshots', 'hsDeaths', 'teamkills', 'suicides', 'streak', 'bestStreak', 'revives', 'revived', 'heals', 'xp']) q[k] = num(p[k]);
      q.playedMs = num(p.playedMs);
      if (p.online && p.loginAt) q.playedMs += Math.max(0, saved - num(p.loginAt));
      q.timeSrc = 'track';
      for (const [c, n] of Object.entries(p.byClass || {})) q.byClass[String(c)] = num(n);
      for (const [id, v] of Object.entries(p.xpBy || {})) if (v) q.xpBy[String(id)] = { n: num(v.n), xp: num(v.xp) };
      const wl = Array.isArray(p.weapons) ? p.weapons : [];
      for (const w of wl) if (w && w.id) q.weapons[String(w.id)] = { kills: num(w.kills), hs: num(w.hs) };
      q.log = (Array.isArray(p.log) ? p.log : []).filter(e => e && typeof e === 'object').slice(-LOG_MAX).map(e => ({
        ts: num(e.ts), type: ['kill', 'death', 'teamkill', 'suicide'].includes(e.type) ? e.type : 'death',
        other: e.other ? String(e.other) : null, otherCls: e.otherCls || null, myCls: e.myCls || null,
        weapon: e.weapon ? String(e.weapon) : null, hs: !!e.hs, veh: !!e.veh, tk: !!e.tk,
      }));
      s.players.set(q.id, q);
    }
    for (const w of snap.weapons || []) if (w && w.id) s.weapons.set(String(w.id), { kills: num(w.kills), hs: num(w.hs) });
    return s;
  }
}

// ---- Auswertung (auch fürs Fenster): abgeleitete Zahlen
const C4 = /\bC-?4\b/i;
const c4Kills = p => (p.weapons || []).reduce((n, w) => n + (w.name && C4.test(w.name) ? w.kills : 0), 0);

// Verhältnis; ist der Nenner 0 oder kleiner, zählt einfach der Zähler (z. B. Kills)
const ratio = (num, den) => (den > 0 ? num / den : num);
// Echte K/D = Kills / (Tode − Belebt): Tode, nach denen man wiederbelebt wurde, zählen nicht als echter Verlust
const realKd = p => ratio(p.kills || 0, (p.deaths || 0) - (p.revived || 0));
// K+R/D = (Kills + selbst durchgeführte Revives) / Tode
const krd = p => ratio((p.kills || 0) + (p.revives || 0), p.deaths || 0);

function derive(p, endAt) {
  const ms = activeMs(p, endAt);
  const mins = ms / 60000;
  return {
    ms, mins, kd: ratio(p.kills, p.deaths), rkd: realKd(p), krd: krd(p), hsr: p.kills ? p.headshots / p.kills : 0,
    kpm: mins > 0 ? p.kills / mins : 0, xph: mins > 0 ? p.xp / (mins / 60) : 0, c4: c4Kills(p),
  };
}

function totals(snap, endAt = snap.takenAt) {
  const t = { kills: 0, deaths: 0, headshots: 0, teamkills: 0, revives: 0, revived: 0, heals: 0, xp: 0, c4: 0, ms: 0, byClass: {} };
  for (const p of snap.players) {
    for (const k of ['kills', 'deaths', 'headshots', 'teamkills', 'revives', 'revived', 'heals', 'xp']) t[k] += p[k] || 0;
    t.c4 += c4Kills(p);
    t.ms += activeMs(p, endAt);
    for (const [c, n] of Object.entries(p.byClass || {})) t.byClass[c] = (t.byClass[c] || 0) + n;
  }
  t.kd = ratio(t.kills, t.deaths);
  t.rkd = realKd(t);
  t.krd = krd(t);
  t.hsr = t.kills ? t.headshots / t.kills : 0;
  return t;
}

module.exports = { Session, derive, totals, activeMs, c4Kills, realKd, krd, MAX_HISTORY, LOG_MAX, LOG_MAX_HISTORY, REVIVE_XP, HEAL_XP };
