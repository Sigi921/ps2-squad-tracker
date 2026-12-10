const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('events');
const { Stream } = require('../lib/stream');

class FakeWS extends EventEmitter {
  constructor(url) { super(); this.url = url; this.readyState = 0; this.sent = []; FakeWS.last = this; FakeWS.count++; }
  send(s) { this.sent.push(JSON.parse(s)); }
  close() { this.readyState = 3; this.emit('close'); }
  open() { this.readyState = 1; this.emit('open'); }
}
FakeWS.count = 0;

test('Subscribe nach Open mit Charakteren und Events, Payload wird weitergereicht', () => {
  const s = new Stream({ WebSocketImpl: FakeWS, serviceId: 's:Sigi9', reconnectMs: 10, watchdogMs: 100000 });
  const got = [];
  s.on('event', e => got.push(e));
  s.setCharacters(['1', '2']);
  s.start();
  assert.match(FakeWS.last.url, /service-id=s:Sigi9/);
  FakeWS.last.open();
  const sub = FakeWS.last.sent.find(m => m.action === 'subscribe');
  assert.deepStrictEqual(sub.characters, ['1', '2']);
  assert.ok(sub.eventNames.includes('Death') && sub.eventNames.includes('GainExperience'));
  assert.ok(!('logicalAndCharactersWithWorlds' in sub));
  FakeWS.last.emit('message', JSON.stringify({ type: 'serviceMessage', payload: { event_name: 'Death', character_id: '1' } }));
  FakeWS.last.emit('message', JSON.stringify({ type: 'heartbeat' }));
  assert.strictEqual(got.length, 1);
  s.stop();
});

test('Änderung der Auswahl abonniert neu; leere Auswahl nur clearSubscribe', () => {
  const s = new Stream({ WebSocketImpl: FakeWS, serviceId: 's:x', watchdogMs: 100000 });
  s.start(); FakeWS.last.open();
  s.setCharacters(['9']);
  s.setCharacters([]);
  const acts = FakeWS.last.sent.map(m => m.action);
  assert.deepStrictEqual(acts, ['clearSubscribe', 'clearSubscribe', 'subscribe', 'clearSubscribe']);
  s.stop();
});

test('Reconnect nach Verbindungsabbruch', async () => {
  const s = new Stream({ WebSocketImpl: FakeWS, serviceId: 's:x', reconnectMs: 20, watchdogMs: 100000 });
  const states = [];
  s.on('state', v => states.push(v));
  s.start(); FakeWS.last.open();
  const before = FakeWS.count;
  FakeWS.last.close();
  await new Promise(r => setTimeout(r, 60));
  assert.strictEqual(FakeWS.count, before + 1);
  assert.deepStrictEqual(states, [true, false]);
  s.stop();
});

test('Watchdog baut bei fehlendem Heartbeat neu auf', async () => {
  const s = new Stream({ WebSocketImpl: FakeWS, serviceId: 's:x', reconnectMs: 10, watchdogMs: 30 });
  s.on('log', () => {});
  s.start(); FakeWS.last.open();
  const before = FakeWS.count;
  await new Promise(r => setTimeout(r, 120));
  assert.ok(FakeWS.count > before);
  s.stop();
});

test('Zusätzliche Login-IDs: eigenes Abo nur für Login/Logout, ohne Doppelungen', () => {
  const s = new Stream({ WebSocketImpl: FakeWS, serviceId: 's:x', watchdogMs: 100000 });
  s.start(); FakeWS.last.open();
  s.setCharacters(['1', '2'], ['2', '3', '4', '3']);
  const subs = FakeWS.last.sent.filter(m => m.action === 'subscribe');
  assert.deepStrictEqual(subs[0].characters, ['1', '2']);
  assert.ok(subs[0].eventNames.includes('Death'));
  assert.deepStrictEqual(subs[1].characters, ['3', '4']);
  assert.deepStrictEqual(subs[1].eventNames, ['PlayerLogin', 'PlayerLogout']);
  s.setCharacters([], ['5']);                       // nur Login-IDs
  assert.deepStrictEqual(FakeWS.last.sent.filter(m => m.action === 'subscribe').pop().characters, ['5']);
  s.stop();
});
