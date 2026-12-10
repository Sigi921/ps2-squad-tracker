'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../renderer/plates');

const names = [{ id: '1', name: 'AskiiVS' }, { id: '2', name: 'Bert' }, { id: '3', name: 'MedicMaus' }, { id: '4', name: 'Dora' }];

test('Namensabgleich: Titel und Tag werden ignoriert, OCR-Verwechslungen toleriert', () => {
  for (const t of ['[DWHQ] Dreadnaught AskiiVS', '.   8[DWHO] DreadnaughtAskiivs', '.   A(0wHg) TE AskilVS', 'AskiiVS']) assert.equal(P.matchPlate(t, names).id, '1', t);
  assert.equal(P.matchPlate('[ABC] MedicMaus', names).id, '3');
  assert.equal(P.matchPlate('[ABC] Medlc Maus', names).id, '3', 'i/l-Verwechslung, Leerzeichen');
  assert.equal(P.matchPlate('x MedicMous', names).id, '3', 'ein Zeichen daneben');
});

test('Namensabgleich: kurze Namen nur exakt am Ende, Fremde und Mehrdeutiges werden verworfen', () => {
  assert.equal(P.matchPlate('[TAG] Bert', names).id, '2');
  assert.equal(P.matchPlate('[TAG] Berta', names), null, 'anderer Name');
  assert.equal(P.matchPlate('[TAG] Bernd', names), null);
  assert.equal(P.matchPlate('Dreadnaught', names), null, 'nur der Titel');
  assert.equal(P.matchPlate('', names), null);
  assert.equal(P.matchPlate('zufälliger Text 123', names), null);
  const twins = [{ id: 'a', name: 'KillerAB' }, { id: 'b', name: 'KillerAC' }];
  assert.equal(P.matchPlate('KillerAX', twins), null, 'zwei gleich gute Treffer -> lieber nichts');
  assert.equal(P.matchPlate('KillerAB', twins).id, 'a');
});
