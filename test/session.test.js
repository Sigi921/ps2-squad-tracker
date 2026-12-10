'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { Session, derive, totals, activeMs, c4Kills, realKd, krd } = require('../lib/session');
const { SessionStore } = require('../lib/sessionstore');

let t = 1_700_000_000_000;
const mk = (onlineOf) => { const s = new Session({ now: () => t }); s.setTracked({ A: { name: 'Alpha', faction: 2 }, B: { name: 'Bravo', faction: 2 } }, onlineOf); return s; };
const death = o => ({ event_name: 'Death', character_id: 'X', attacker_character_id: 'Y', character_loadout_id: '6', attacker_loadout_id: '4', attacker_weapon_id: '80', is_headshot: '0', team_id: '2', attacker_team_id: '3', ...o });
const xp = o => ({ event_name: 'GainExperience', character_id: 'A', experience_id: '1', amount: '100', other_id: '0', ...o });
const P = (s, id) => s.snapshot().players.find(p => p.id === id);

test('Kills, Headshots, Streak, Waffen (pro Spieler und Gruppe)', () => {
  const s = mk();
  assert.equal(s.handle(death({ attacker_character_id: 'A', is_headshot: '1' })), true);
  s.handle(death({ attacker_character_id: 'A' }));
  s.handle(death({ attacker_character_id: 'A', attacker_weapon_id: '81' }));
  let a = P(s, 'A');
  assert.deepEqual([a.kills, a.headshots, a.streak, a.bestStreak, a.deaths], [3, 1, 3, 3, 0]);
  s.handle(death({ character_id: 'A', attacker_character_id: 'Z', is_headshot: '1', character_loadout_id: '4' }));
  a = P(s, 'A');
  assert.deepEqual([a.deaths, a.hsDeaths, a.streak, a.bestStreak, a.byClass], [1, 1, 0, 3, { medic: 1 }]);
  const w = s.snapshot({ names: { 80: 'NS-11A' } }).weapons.sort((x, y) => y.kills - x.kills);
  assert.deepEqual(w.map(x => [x.id, x.name, x.kills, x.hs]), [['80', 'NS-11A', 2, 1], ['81', null, 1, 0]]);
  assert.deepEqual(P(s, 'A').weapons.map(x => [x.id, x.kills]).sort(), [['80', 2], ['81', 1]]);
  assert.deepEqual(s.weaponIds().sort(), ['80', '81']);
});

test('Teamkills zählen nicht als Kill, Selbstmord und Umwelt als Tod', () => {
  const s = mk();
  s.handle(death({ attacker_character_id: 'A', team_id: '2', attacker_team_id: '2' }));
  assert.deepEqual([P(s, 'A').kills, P(s, 'A').teamkills, P(s, 'A').streak], [0, 1, 0]);
  s.handle(death({ character_id: 'A', attacker_character_id: 'A' }));
  s.handle(death({ character_id: 'A', attacker_character_id: '0' }));
  assert.deepEqual([P(s, 'A').deaths, P(s, 'A').suicides], [2, 2]);
  assert.equal(s.snapshot().weapons.length, 0);
  assert.deepEqual(P(s, 'A').log.map(e => e.type), ['teamkill', 'suicide', 'suicide']);
});

test('Tracker gegen Tracker: ein Event zählt Kill und Tod, beide Logs', () => {
  const s = mk();
  s.handle(death({ character_id: 'A', attacker_character_id: 'B' }));
  assert.deepEqual([P(s, 'A').deaths, P(s, 'B').kills], [1, 1]);
  assert.equal(P(s, 'A').log[0].other, 'B'); assert.equal(P(s, 'B').log[0].other, 'A');
});

test('Untracked: nichts passiert, Werte bleiben nach dem Entfernen', () => {
  const s = mk();
  assert.equal(s.handle(death({})), false);
  s.handle(death({ attacker_character_id: 'A' }));
  s.setTracked({ B: { name: 'Bravo', faction: 2 } });
  assert.equal(s.handle(death({ attacker_character_id: 'A' })), false);
  const a = P(s, 'A');
  assert.equal(a.kills, 1); assert.equal(a.active, false);
  assert.equal(P(s, 'B').active, true);
});

test('XP: Heals, Revives (gegeben/erhalten), Aufschlüsselung nach XP-Art', () => {
  const s = mk();
  s.handle(xp({ amount: '10', experience_id: '4' }));
  s.handle(xp({ amount: '10', experience_id: '4' }));
  s.handle(xp({ amount: '10', experience_id: '51' }));
  s.handle(xp({ amount: '75', experience_id: '7', other_id: 'B' }));
  s.handle(xp({ character_id: 'Q', experience_id: '53', other_id: 'A' }));   // fremder Medic belebt A
  s.handle(xp({ character_id: 'Q', experience_id: '1', other_id: 'A' }));    // kein Revive
  const a = P(s, 'A');
  assert.deepEqual([a.xp, a.heals, a.revives, a.revived, P(s, 'B').revived], [105, 3, 1, 1, 1]);
  assert.deepEqual(a.xpBy['4'], { n: 2, xp: 20, name: null });
  assert.equal(s.snapshot({ xpNames: { 4: 'Heal Player' } }).players[0].xpBy['4'].name, 'Heal Player');
  assert.deepEqual(s.xpIds().sort(), ['4', '51', '7']);
  assert.equal(s.handle(xp({ character_id: 'Q' })), false);
});

test('C4-Kills über den Waffennamen', () => {
  const s = mk();
  for (let i = 0; i < 3; i++) s.handle(death({ attacker_character_id: 'A', attacker_weapon_id: '6005' }));
  s.handle(death({ attacker_character_id: 'A', attacker_weapon_id: '80' }));
  const a = s.snapshot({ names: { 6005: 'C4', 80: 'NS-11A' } }).players[0];
  assert.equal(c4Kills(a), 3);
  assert.equal(derive(a, t).c4, 3);
  assert.equal(c4Kills(s.snapshot().players[0]), 0);      // Namen noch unbekannt
  assert.equal(totals(s.snapshot({ names: { 6005: 'C4' } })).c4, 3);
});

test('Log: wer hat wen getötet, Waffe, Klasse, Headshot; Begrenzung; Gegnerliste', () => {
  const s = mk();
  t += 1000; s.handle(death({ attacker_character_id: 'A', character_id: 'E1', character_loadout_id: '11', attacker_loadout_id: '6', is_headshot: '1', timestamp: String(t / 1000) }));
  t += 1000; s.handle(death({ character_id: 'A', attacker_character_id: 'E2', character_loadout_id: '6', attacker_loadout_id: '14', attacker_weapon_id: '777', attacker_vehicle_id: '0', timestamp: String(t / 1000) }));
  const [k, d] = P(s, 'A').log;
  assert.deepEqual([k.type, k.other, k.otherCls, k.myCls, k.hs, k.weapon], ['kill', 'E1', 'medic', 'heavy', true, '80']);
  assert.deepEqual([d.type, d.other, d.otherCls, d.myCls, d.weapon, d.veh], ['death', 'E2', 'max', 'heavy', '777', false]);
  assert.equal(k.ts, t - 1000);
  assert.deepEqual(s.opponentIds(), ['E2', 'E1']);                  // neueste zuerst
  for (let i = 0; i < 200; i++) s.handle(death({ attacker_character_id: 'A', character_id: 'V' + i }));
  assert.equal(P(s, 'A').log.length, 150);
  assert.equal(s.snapshot({ logMax: 40 }).players[0].log.length, 40);
  const opp = { E2: { name: 'Zed', tag: 'ZZ' }, V199: { name: 'V' }, Nope: { name: 'x' } };
  assert.deepEqual(Object.keys(s.snapshot({ opp, logMax: 5 }).opp), ['V199']);
});

test('Spielzeit zählt ab Login: Event, Logout, erneuter Login, Roster-Status', () => {
  const s = mk(id => (id === 'A' ? true : false));        // A online, B offline
  t += 60_000;
  assert.equal(activeMs(P(s, 'A'), t), 60_000);
  assert.equal(activeMs(P(s, 'B'), t), 0);
  assert.equal(P(s, 'B').online, false);
  s.handle({ event_name: 'PlayerLogin', character_id: 'B', timestamp: String(t / 1000) });
  assert.equal(P(s, 'B').timeSrc, 'login');
  t += 120_000;
  assert.equal(activeMs(P(s, 'B'), t), 120_000);
  s.handle({ event_name: 'PlayerLogout', character_id: 'B', timestamp: String(t / 1000) });
  t += 300_000;
  assert.equal(activeMs(P(s, 'B'), t), 120_000, 'Zeit steht nach dem Logout');
  s.handle({ event_name: 'PlayerLogin', character_id: 'B', timestamp: String(t / 1000) });
  t += 60_000;
  assert.equal(activeMs(P(s, 'B'), t), 180_000, 'Zeit läuft über mehrere Logins weiter');
  // Login von A während "geraten": altes Intervall wird geschlossen
  s.handle({ event_name: 'PlayerLogin', character_id: 'A', timestamp: String(t / 1000) });
  assert.equal(activeMs(P(s, 'A'), t), 540_000);
  assert.equal(P(s, 'A').timeSrc, 'login');
  // nicht verfolgte Login-Events ändern nichts
  assert.equal(s.handle({ event_name: 'PlayerLogin', character_id: 'Q', timestamp: '1' }), false);
});

test('Keine Census-Login-Korrektur mehr: Zeit startet beim Login-Event oder beim Tool-Start', () => {
  const s = mk(() => true);                        // beide laut Roster schon online, kein Login-Event gesehen
  assert.equal(P(s, 'A').timeSrc, 'track');
  t += 90_000;
  assert.equal(activeMs(P(s, 'A'), t), 90_000);    // nie mehr als die Zeit seit Tool-Start
  assert.equal(s.needLoginCheck, undefined);
  assert.equal(s.applyLastLogin, undefined);
  // Offline beim Start, später Login-Event -> Zeit ab dem Event
  const o = mk(id => id === 'A');
  t += 30_000;
  o.handle({ event_name: 'PlayerLogin', character_id: 'B', timestamp: String((t - 10_000) / 1000) });
  t += 10_000;
  assert.equal(activeMs(P(o, 'B'), t), 20_000);
  assert.equal(P(o, 'B').timeSrc, 'login');
});

test('Echte K/D = Kills / (Tode − Belebt), K+R/D = (Kills + Revives) / Tode', () => {
  const s = mk();
  for (let i = 0; i < 6; i++) s.handle(death({ attacker_character_id: 'A' }));
  for (let i = 0; i < 3; i++) s.handle(death({ character_id: 'A', attacker_character_id: 'Z' }));
  s.handle(xp({ character_id: 'Q', experience_id: '53', other_id: 'A' }));   // A wurde 2x belebt
  s.handle(xp({ character_id: 'Q', experience_id: '7', other_id: 'A' }));
  s.handle(xp({ experience_id: '7', other_id: 'B' }));                        // A belebt B 2x
  s.handle(xp({ experience_id: '53', other_id: 'B' }));
  let snap = s.snapshot();
  let d = derive(P(s, 'A'), snap.takenAt);
  assert.deepEqual([d.kd, d.rkd, d.krd], [2, 6, 8 / 3]);
  assert.equal(realKd({ kills: 6, deaths: 3, revived: 3 }), 6, 'Nenner 0 -> Kills');
  assert.equal(realKd({ kills: 6, deaths: 2, revived: 5 }), 6, 'Nenner < 0 -> Kills');
  assert.equal(realKd({ kills: 7, deaths: 0, revived: 0 }), 7);
  assert.equal(krd({ kills: 4, revives: 3, deaths: 0 }), 7, 'ohne Tode: Summe');
  assert.equal(krd({ kills: 0, revives: 0, deaths: 0 }), 0);
  const tot = totals(snap);
  assert.deepEqual([tot.kd, tot.rkd, tot.krd], [2, 6 / (3 - 2), (6 + 2) / 3]);
});

test('Nicht mehr verfolgt: Zeit friert ein; erneutes Tracken startet das Intervall neu', () => {
  const s = mk();
  t += 60_000;
  s.setTracked({ B: { name: 'Bravo', faction: 2 } });
  t += 600_000;
  assert.equal(activeMs(P(s, 'A'), t), 60_000);
  s.setTracked({ A: { name: 'Alpha', faction: 2 }, B: { name: 'Bravo', faction: 2 } }, () => true);
  t += 30_000;
  assert.equal(activeMs(P(s, 'A'), t), 90_000);
});

test('Roster-Abgleich: nur geratene Zeiten werden angepasst', () => {
  const s = mk(() => false);
  assert.equal(s.syncOnline(() => true), true);                   // B und A waren offline, sind es laut Roster nicht mehr
  assert.equal(P(s, 'A').online, true);
  t += 1000;
  s.handle({ event_name: 'PlayerLogin', character_id: 'A', timestamp: String(t / 1000) });
  assert.equal(s.syncOnline(() => false), true);                  // B (geraten) geschlossen
  assert.equal(P(s, 'A').online, true, 'A hat ein echtes Login-Event: Roster ignoriert');
  assert.equal(P(s, 'B').online, false);
  s.handle({ event_name: 'PlayerLogout', character_id: 'A', timestamp: String(t / 1000) });
  s.syncOnline(() => true);
  assert.equal(P(s, 'A').online, false, 'nach echtem Logout öffnet ein veralteter Roster nichts mehr');
});

test('Auswertung: K/T, HS%, KPM, XP/h nach Spielzeit; Summen', () => {
  const s = mk();
  for (let i = 0; i < 6; i++) s.handle(death({ attacker_character_id: 'A', is_headshot: i < 2 ? '1' : '0' }));
  s.handle(death({ character_id: 'A', attacker_character_id: 'Z' }));
  s.handle(death({ character_id: 'A', attacker_character_id: 'Z', character_loadout_id: '4' }));
  s.handle(xp({ amount: '1000' }));
  t += 10 * 60000;
  const snap = s.snapshot();
  const a = snap.players.find(p => p.id === 'A');
  const d = derive(a, snap.takenAt);
  assert.equal(d.kd, 3); assert.ok(Math.abs(d.hsr - 1 / 3) < 1e-9);
  assert.ok(Math.abs(d.kpm - 0.6) < 1e-9); assert.ok(Math.abs(d.xph - 6000) < 1e-6);
  const tot = totals(snap);
  assert.deepEqual([tot.kills, tot.deaths, tot.xp, tot.byClass], [6, 2, 1000, { heavy: 1, medic: 1 }]);
  assert.equal(derive({ ...a, kills: 0, deaths: 0 }, snap.takenAt).kd, 0);
});

test('Stand aus 4.4.0 (ohne neue Felder) wird nicht zum Problem', () => {
  const old = { v: 1, startedAt: t - 600_000, updatedAt: t, takenAt: t, weapons: [{ id: '80', kills: 2, hs: 0 }],
    players: [{ id: 'A', name: 'Alpha', faction: 2, since: t - 300_000, kills: 2, deaths: 1, headshots: 0, hsDeaths: 0, teamkills: 0, suicides: 0, streak: 0, bestStreak: 2, revives: 0, revived: 0, xp: 5, byClass: { heavy: 1 }, active: true }] };
  assert.equal(activeMs(old.players[0], t), 300_000);
  assert.equal(totals(old).kills, 2);
  const r = Session.restore(old, { now: () => t });
  assert.equal(P(r, 'A') ? 1 : r.snapshot().players.length, 1);
  assert.deepEqual(r.snapshot().players[0].log, []);
});

test('Speichern und Wiederherstellen: Spielzeit bleibt, Log bleibt, Spieler müssen neu aufgenommen werden', () => {
  const s = mk();
  s.handle(death({ attacker_character_id: 'A' }));
  s.handle(death({ character_id: 'A' }));
  t += 120_000;
  const snap = JSON.parse(JSON.stringify(s.snapshot({ names: { 80: 'X' } })));
  t += 600_000;                                             // Programm war 10 min zu
  const r = Session.restore(snap, { now: () => t });
  assert.equal(activeMs(r.snapshot().players[0], t), 120_000, 'nur die Zeit bis zum Speichern zählt');
  r.setTracked({ A: { name: 'Alpha', faction: 2 } }, () => true);
  t += 60_000;
  assert.equal(activeMs(r.snapshot().players.find(p => p.id === 'A'), t), 180_000);
  const a = r.snapshot().players.find(p => p.id === 'A');
  assert.equal(a.kills, 1); assert.equal(a.deaths, 1); assert.equal(a.log.length, 2);
  assert.equal(r.weapons.get('80').kills, 1);
  assert.equal(Session.restore(null).players.size, 0);
  assert.equal(Session.restore({ v: 9 }).players.size, 0);
  const junk = Session.restore({ v: 2, players: [null, { id: 'q', kills: 'x', log: [null, 5, { type: 'wtf', ts: 'a' }], weapons: 'x', xpBy: { 4: null } }], weapons: [null] });
  assert.equal(junk.players.get('q').kills, 0); assert.equal(junk.players.get('q').log[0].type, 'death');
  assert.equal(mk().isEmpty(), true); assert.equal(s.isEmpty(), false);
});

test('Speicher: Verlauf begrenzt, Löschen, Gegner-Cache, kaputte Datei, atomares Schreiben', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ss-')), 'sessions.json');
  const st = new SessionStore(file);
  for (let i = 0; i < 35; i++) st.archive({ v: 2, startedAt: i, updatedAt: i, players: [], weapons: [] }, i + 1);
  assert.equal(st.history.length, 30);
  assert.equal(st.history[0].startedAt, 34);
  st.remove(34); assert.equal(st.history[0].startedAt, 33);
  st.names = { 80: 'X' }; st.xpNames = { 4: 'Heal Player' };
  for (let i = 0; i < 3100; i++) st.opp['c' + i] = { name: 'n' + i, at: i };
  st.trimOpp();
  assert.equal(Object.keys(st.opp).length, 3000);
  assert.ok(st.opp.c3099 && !st.opp.c0);
  st.current = { v: 2, startedAt: 5, players: [], weapons: [] };
  st.save();
  assert.equal(fs.existsSync(file + '.tmp'), false);
  const again = new SessionStore(file);
  assert.deepEqual([again.history.length, again.names, again.xpNames, again.current.startedAt, Object.keys(again.opp).length], [29, { 80: 'X' }, { 4: 'Heal Player' }, 5, 3000]);
  fs.writeFileSync(file, '{kaputt');
  const broken = new SessionStore(file);
  assert.deepEqual([broken.history, broken.current, broken.opp], [[], null, {}]);
});

test('Eigener Charakter: selfId wird mitgespeichert und wiederhergestellt', () => {
  const s = mk();
  assert.equal(s.snapshot().selfId, null);
  s.setSelf(12345);
  const snap = JSON.parse(JSON.stringify(s.snapshot()));
  assert.equal(snap.selfId, '12345');
  assert.equal(Session.restore(snap).selfId, '12345');
  s.setSelf(null); assert.equal(s.snapshot().selfId, null);
});
