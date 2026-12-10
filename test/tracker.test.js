const test = require('node:test');
const assert = require('node:assert');
const { Tracker } = require('../lib/tracker');

function setup(opts = {}) {
  let t = 1_000_000;
  const tr = new Tracker({ now: () => t, fallbackSeconds: 60, ...opts });
  tr.setTracked({ A: { name: 'Alpha', faction: 2 }, B: { name: 'Bravo', faction: 2 }, M: { name: 'Medi', faction: 2 } });
  tr.setClasses({ medic: true, heavy: true, engineer: true, infiltrator: true, lightassault: true, max: true });
  const log = [];
  tr.on('death', d => log.push(['death', d.characterId, d.className, d.isHeadshot]));
  tr.on('alive', a => log.push(['alive', a.characterId, a.reason]));
  return { tr, log, adv: ms => { t += ms; }, now: () => t };
}
const death = (id, lo, ts, extra = {}) => ({ event_name: 'Death', character_id: id, character_loadout_id: String(lo), timestamp: String(ts), attacker_character_id: 'X', ...extra });

test('Klasse aus Loadout: Heavy NC=6, Medic TR=11, MAX VS=21', () => {
  const { tr, log } = setup();
  tr.handle(death('A', 6, 100)); tr.handle(death('B', 11, 100)); tr.handle(death('M', 21, 100));
  assert.deepStrictEqual(log.map(l => l[2]), ['heavy', 'medic', 'max']);
});

test('Klassenfilter unterdrückt Toast, Zustand bleibt', () => {
  const { tr, log } = setup();
  tr.setClasses({ heavy: false });
  tr.handle(death('A', 6, 100));
  assert.strictEqual(log.length, 0);
  assert.strictEqual(tr.dead.size, 1);
});

test('Nicht getrackte Spieler werden ignoriert', () => {
  const { tr, log } = setup();
  tr.handle(death('ZZZ', 4, 100));
  assert.strictEqual(log.length, 0);
});

test('Revive (XP 7) beim Medic entfernt Toast des Wiederbelebten', () => {
  const { tr, log } = setup();
  tr.handle(death('A', 6, 100));
  tr.handle({ event_name: 'GainExperience', character_id: 'SOMEMEDIC', experience_id: '7', other_id: 'A', timestamp: '101' });
  assert.deepStrictEqual(log[1], ['alive', 'A', 'revive']);
});

test('Squad-Revive (XP 53) funktioniert', () => {
  const { tr, log } = setup();
  tr.handle(death('A', 6, 100));
  tr.handle({ event_name: 'GainExperience', character_id: 'M', experience_id: '53', other_id: 'A', timestamp: '101' });
  assert.strictEqual(log[1][2], 'revive');
});

test('Aktivität des Spielers nach Grace-Zeit = lebt (Respawn)', () => {
  const { tr, log } = setup();
  tr.handle(death('A', 6, 100));
  tr.handle({ event_name: 'GainExperience', character_id: 'A', experience_id: '4', timestamp: '101' }); // < 2.5s: ignoriert
  assert.strictEqual(log.length, 1);
  tr.handle({ event_name: 'GainExperience', character_id: 'A', experience_id: '4', timestamp: '110' });
  assert.deepStrictEqual(log[1], ['alive', 'A', 'activity']);
});

test('Getrackter Spieler als Täter = lebt', () => {
  const { tr, log } = setup();
  tr.handle(death('A', 6, 100));
  tr.handle(death('ENEMY', 6, 120, { attacker_character_id: 'A' }));
  assert.deepStrictEqual(log[1], ['alive', 'A', 'activity']);
});

test('Login / Logout räumen auf', () => {
  const { tr, log } = setup();
  tr.handle(death('A', 6, 100)); tr.handle(death('B', 4, 100));
  tr.handle({ event_name: 'PlayerLogin', character_id: 'A' });
  tr.handle({ event_name: 'PlayerLogout', character_id: 'B' });
  assert.deepStrictEqual(log.filter(l => l[0] === 'alive').map(l => l[2]), ['login', 'logout']);
});

test('Fallback-Timeout nach 60s', () => {
  const { tr, log, adv } = setup();
  tr.handle(death('A', 6, 100));
  adv(59_000); tr.tick(); assert.strictEqual(log.length, 1);
  adv(2_000); tr.tick(); assert.deepStrictEqual(log[1], ['alive', 'A', 'timeout']);
});

test('Erneuter Tod ersetzt Toast (alive redeath + neues death)', () => {
  const { tr, log } = setup();
  tr.handle(death('A', 6, 100)); tr.handle(death('A', 4, 200));
  assert.deepStrictEqual(log.map(l => l[0]), ['death', 'alive', 'death']);
  assert.strictEqual(log[2][2], 'medic');
});

test('Headshot-Flag', () => {
  const { tr, log } = setup();
  tr.handle(death('A', 6, 100, { is_headshot: '1' }));
  assert.strictEqual(log[0][3], true);
});

test('Spieler aus Tracking entfernen räumt Toast ab', () => {
  const { tr, log } = setup();
  tr.handle(death('A', 6, 100));
  tr.setTracked({ B: { name: 'Bravo', faction: 2 } });
  assert.deepStrictEqual(log[1], ['alive', 'A', 'untracked']);
});
