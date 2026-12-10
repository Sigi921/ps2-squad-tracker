'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Radar } = require('../lib/radar');

const names = [{ id: '1', name: 'AskiiVS' }, { id: '2', name: 'Wh1tebe4rd' }, { id: '3', name: 'Bjoerek' }, { id: '4', name: 'MalloryKnoxx' }, { id: '5', name: 'EUNO1SA' }, { id: '6', name: 'Sigi9' }];
const LIST = ['1 (iii) Yr Askiivs', '3     Bjoerek', '6 [+] SigiS &', '& SPADES', '2 (ii) Whltebedrd', '4 [+] MalloryKnoxx sal', '@ HEARTS'];

function make(extra) {
  let t = 1000;
  const r = new Radar({ getNames: () => names, getSelf: () => ({ id: '1', name: 'AskiiVS' }), now: () => t });
  r.configure({ mapMeters: 1000, lostSec: 30, rotates: true, ...extra });
  return { r, tick: ms => { t += ms; }, at: () => t };
}

test('Radar: Squad-Liste ordnet Nummern bekannten Spielern zu (OCR-Fehler werden korrigiert), du selbst fehlst in der Anzeige', () => {
  const { r } = make();
  r.setList(LIST);
  const rows = r.rows().rows;
  assert.deepEqual(rows.map(x => [x.num, x.name, x.known]), [[2, 'Wh1tebe4rd', true], [3, 'Bjoerek', true], [4, 'MalloryKnoxx', true], [6, 'Sigi9', true]], 'Nr. 1 (AskiiVS) bist du');
  assert.ok(rows.every(x => x.state === 'none'), 'noch keine Position');
});

test('Radar: eigene Nummer lässt sich fest einstellen', () => {
  const { r } = make({ selfNum: 3 });
  r.setList(LIST);
  assert.deepEqual(r.rows().rows.map(x => x.num), [1, 2, 4, 6]);
});

test('Radar: Position aus der Karte – Richtung relativ zu dir (oben = vorwärts), Entfernung in Metern, Wörter', () => {
  const { r } = make();
  r.setList(LIST);
  // Karte 260×260, Mittelpunkt (130,130) = du; 1000 m über 260 px ≈ 3,85 m/px
  r.setMap({ w: 260, h: 260, members: [{ num: 2, x: 130, y: 70 }, { num: 3, x: 190, y: 130 }, { num: 4, x: 130, y: 190 }, { num: 6, x: 129, y: 131 }], unknown: [] });
  const by = Object.fromEntries(r.rows().rows.map(x => [x.num, x]));
  assert.equal(by[2].state, 'live'); assert.equal(by[2].angle, 0); assert.equal(by[2].word, 'voraus'); assert.equal(by[2].dist, '230 m');
  assert.equal(by[3].angle, 90); assert.equal(by[3].word, 'rechts');
  assert.equal(by[4].angle, 180); assert.equal(by[4].word, 'hinter dir');
  assert.equal(by[6].near, true); assert.equal(by[6].dist, 'bei dir');
});

test('Radar: Karte nicht mitdrehend -> Himmelsrichtungen statt „rechts/links“', () => {
  const { r } = make({ rotates: false });
  r.setList(LIST);
  r.setMap({ w: 260, h: 260, members: [{ num: 3, x: 190, y: 130 }], unknown: [] });
  const row = r.rows().rows.find(x => x.num === 3);
  assert.equal(row.word, 'O');
  assert.equal(r.rows().rotates, false);
});

test('Radar: Blase ohne lesbare Ziffer wird dem zuletzt dort gesehenen Spieler zugeordnet, Fremde bleiben „unklar“', () => {
  const { r, tick } = make();
  r.setList(LIST);
  r.setMap({ w: 260, h: 260, members: [{ num: 2, x: 100, y: 60 }], unknown: [] });
  tick(300);
  r.setMap({ w: 260, h: 260, members: [], unknown: [{ x: 104, y: 63 }, { x: 220, y: 220 }] });
  const row = r.rows().rows.find(x => x.num === 2);
  assert.equal(row.state, 'folge');
  assert.equal(r.rows().strays.length, 1, 'die zweite Blase gehört niemandem');
  assert.equal(r.rows().strays[0].angle, 135, 'unten rechts');
});

test('Radar: ohne neue Sicht bleibt die letzte Richtung stehen („zuletzt“) und verfällt nach der eingestellten Zeit', () => {
  const { r, tick } = make({ lostSec: 20 });
  r.setList(LIST);
  r.setMap({ w: 260, h: 260, members: [{ num: 3, x: 190, y: 130 }], unknown: [] });
  tick(5000);
  let row = r.rows().rows.find(x => x.num === 3);
  assert.equal(row.state, 'last'); assert.equal(row.age, 5);
  tick(20000);
  row = r.rows().rows.find(x => x.num === 3);
  assert.equal(row.state, 'none');
});

test('Radar: unbekannter Name aus der Liste wird übernommen, häufigste Schreibweise gewinnt; Nummer ohne Listeneintrag heißt „Nr. X“', () => {
  const { r } = make();
  r.setList(['5 [+] Zorbax']); r.setList(['5 [+] Zorbax']); r.setList(['5 [+] Zorbux']);
  r.setMap({ w: 260, h: 260, members: [{ num: 5, x: 130, y: 100 }, { num: 9, x: 150, y: 130 }], unknown: [] });
  const rows = r.rows().rows;
  assert.equal(rows.find(x => x.num === 5).name, 'Zorbax');
  assert.equal(rows.find(x => x.num === 5).known, false);
  assert.equal(rows.find(x => x.num === 9).name, 'Nr. 9');
});

test('Radar: Listeneinträge verschwinden nach 45 s ohne Bestätigung (Squad verlassen)', () => {
  const { r, tick } = make();
  r.setList(LIST);
  tick(46000);
  r.setList(['3     Bjoerek']);
  assert.deepEqual(r.rows().rows.map(x => x.num), [3]);
});

test('Radar: Entfernungen werden gerundet (5 m unter 100, 10 m darüber) und folgen der Kartenbreite', () => {
  const { r } = make({ mapMeters: 500 });
  r.setList(LIST);
  r.setMap({ w: 260, h: 260, members: [{ num: 3, x: 130, y: 130 - 26 }, { num: 4, x: 130, y: 130 - 100 }], unknown: [] });
  const by = Object.fromEntries(r.rows().rows.map(x => [x.num, x.dist]));
  assert.equal(by[3], '50 m');
  assert.equal(by[4], '190 m');
});

test('Radar: Drehung – die Richtung zum zuletzt gesehenen Spieler wandert gegen die Kameradrehung', () => {
  const { r, tick } = make();
  r.setList(LIST);
  r.setTurn(0);
  r.setMap({ w: 260, h: 260, members: [{ num: 3, x: 130, y: 60 }], unknown: [] });     // genau vor dir
  tick(3000);                                                                            // nicht mehr sichtbar
  const angle = () => r.rows().rows.find(x => x.num === 3).angle;
  assert.equal(angle(), 0);
  r.setTurn(90);                                                                         // 90° nach rechts gedreht -> Spieler jetzt links
  assert.equal(angle(), 270);
  assert.equal(r.rows().rows.find(x => x.num === 3).word, 'links');
  r.setTurn(180);                                                                        // hinter dir
  assert.equal(angle(), 180);
  r.setTurn(-45);                                                                        // nach links gedreht -> vorne rechts
  assert.equal(angle(), 45);
  r.setTurn(360 + 10);
  assert.equal(angle(), 350);
});

test('Radar: neue Sichtung setzt den Bezug neu (Drehung davor zählt nicht mehr)', () => {
  const { r, tick } = make();
  r.setList(LIST);
  r.setTurn(500);
  r.setMap({ w: 260, h: 260, members: [{ num: 3, x: 190, y: 130 }], unknown: [] });     // rechts
  assert.equal(r.rows().rows.find(x => x.num === 3).angle, 90);
  tick(2000); r.setTurn(530);
  assert.equal(r.rows().rows.find(x => x.num === 3).angle, 60);
});

test('Radar: ohne mitdrehende Karte bleibt der Winkel absolut (keine Drehungskorrektur)', () => {
  const { r, tick } = make({ rotates: false });
  r.setList(LIST);
  r.setMap({ w: 260, h: 260, members: [{ num: 3, x: 190, y: 130 }], unknown: [] });
  tick(3000); r.setTurn(90);
  assert.equal(r.rows().rows.find(x => x.num === 3).angle, 90);
});

test('Radar: Eichen – echte Entfernung eines gerade gelesenen Spielers legt die Kartenbreite fest', () => {
  const { r, tick } = make();
  r.setList(LIST);
  assert.equal(r.calibrate(10).ok, false, 'niemand sichtbar');
  r.setMap({ w: 260, h: 260, members: [{ num: 3, x: 130, y: 100 }, { num: 4, x: 130, y: 200 }], unknown: [] });   // 30 px und 70 px
  const c = r.calibrate(12);
  assert.ok(c.ok && c.num === 3 && c.px === 30, JSON.stringify(c));
  assert.equal(c.mapMeters, 104, '12 m * 260 / 30 px');
  assert.equal(r.rows().rows.find(x => x.num === 3).dist, '10 m');
  assert.equal(r.rows().rows.find(x => x.num === 4).dist, '30 m');   // 70 px * 0,4 m/px = 28 m, auf 5 gerundet
  assert.equal(r.calibrate(12, 4).num, 4, 'bestimmte Nummer wählbar');
  assert.equal(r.calibrate(0).ok, false);
  tick(3000);
  assert.equal(r.calibrate(10).ok, false, 'veraltete Sichtung zählt nicht');
  r.setMap({ w: 260, h: 260, members: [{ num: 3, x: 131, y: 130 }], unknown: [] });
  assert.equal(r.calibrate(10).ok, false, 'zu nah an der Mitte');
});
