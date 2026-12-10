const test = require('node:test');
const assert = require('node:assert');
const { createClient, classOf, effectiveServiceId, PUBLIC_SERVICE_ID } = require('../lib/census');
const { buildRoster } = require('../lib/roster');

function mockFetch(routes) {
  const calls = [];
  const f = async url => {
    calls.push(url);
    for (const [pat, handler] of routes) {
      if (url.includes(pat)) {
        const body = typeof handler === 'function' ? handler(url) : handler;
        if (body instanceof Error) throw body;
        return { ok: true, status: 200, json: async () => body };
      }
    }
    return { ok: true, status: 200, json: async () => ({ returned: 0 }) };
  };
  f.calls = calls;
  return f;
}
const client = f => createClient({ serviceId: 'Sigi9', fetchImpl: f, retries: 0 });

test('Service-ID wird mit s: Präfix versehen, URL korrekt', async () => {
  const f = mockFetch([['character?', { character_list: [{ character_id: '1', name: { first: 'Sigi9' }, faction_id: '2' }] }]]);
  const ch = await client(f).findCharacter('Sigi9');
  assert.deepStrictEqual(ch, { id: '1', name: 'Sigi9', faction: 2 });
  assert.match(f.calls[0], /census\.daybreakgames\.com\/s:Sigi9\/get\/ps2\/character\?name\.first_lower=sigi9/);
});

test('Loadout-Zuordnung', () => {
  assert.strictEqual(classOf(4), 'medic'); assert.strictEqual(classOf('13'), 'heavy');
  assert.strictEqual(classOf(45), 'max'); assert.strictEqual(classOf(999), 'unknown');
});

test('Outfit-Mitglieder per Join (Online-Status aus online_status)', async () => {
  const f = mockFetch([['outfit_member?', { outfit_member_list: [
    { character_id: '1', character: { name: { first: 'Anna' }, faction_id: '2' }, online: { online_status: '0' } },
    { character_id: '2', character: { name: { first: 'Bert' }, faction_id: '2' }, online: { online_status: '1' } },
    { character_id: '3', character: { name: { first: 'Cleo' }, faction_id: '3' }, online: { online_status: '13' } },
  ] }]]);
  const r = await client(f).getOutfitMembers('99');
  assert.strictEqual(r.via, 'join');
  assert.deepStrictEqual(r.members.map(m => m.online), [false, true, true]);
  assert.match(f.calls[0], /c:join=character\^on:character_id/);
});

test('Fallback wenn Join keine Namen liefert', async () => {
  const f = mockFetch([
    ['c:join', { outfit_member_list: [{ character_id: '1' }, { character_id: '2' }] }],
    ['outfit_member?outfit_id=99&c:limit=1000&c:show', { outfit_member_list: [{ character_id: '1' }, { character_id: '2' }] }],
    ['character?character_id', { character_list: [
      { character_id: '1', name: { first: 'Anna' }, faction_id: '2' }, { character_id: '2', name: { first: 'Bert' }, faction_id: '2' }] }],
    ['characters_online_status', { characters_online_status_list: [{ character_id: '2', online_status: '1' }] }],
  ]);
  const r = await client(f).getOutfitMembers('99');
  assert.strictEqual(r.via, 'fallback');
  assert.deepStrictEqual(r.members.map(m => [m.name, m.online]), [['Anna', false], ['Bert', true]]);
});

test('Fallback bei Netzwerkfehler im Join', async () => {
  let n = 0;
  const f = mockFetch([
    ['c:join', () => new Error('boom')],
    ['outfit_member?', { outfit_member_list: [{ character_id: '1' }] }],
    ['character?character_id', { character_list: [{ character_id: '1', name: { first: 'Anna' }, faction_id: '1' }] }],
  ]);
  const r = await client(f).getOutfitMembers('99');
  assert.strictEqual(r.members[0].name, 'Anna');
});

test('Census-Fehler (z. B. ungültige Service-ID) wird als Fehler gemeldet', async () => {
  const f = mockFetch([['character?', { error: 'service_unavailable' }]]);
  await assert.rejects(client(f).findCharacter('x'), /service_unavailable/);
});

test('Roster: eigenes Outfit + Zusatz-Outfit + Einzelspieler, Duplikate zusammengeführt, online zuerst', async () => {
  const f = mockFetch([
    ['character?name.first_lower=sigi9', { character_list: [{ character_id: '1', name: { first: 'Sigi9' }, faction_id: '2' }] }],
    ['outfit_member?character_id=1', { outfit_member_list: [{ character_id: '1', outfit_id: '10' }] }],
    ['outfit?outfit_id=10', { outfit_list: [{ outfit_id: '10', name: 'Own Outfit', alias: 'OWN', member_count: '2' }] }],
    ['outfit?alias_lower=digt', { outfit_list: [{ outfit_id: '20', name: 'Digits', alias: 'DIGT', member_count: '2' }] }],
    ['outfit_member?outfit_id=10', { outfit_member_list: [
      { character_id: '1', character: { name: { first: 'Sigi9' }, faction_id: '2' }, online: { online_status: '1' } },
      { character_id: '2', character: { name: { first: 'Zed' }, faction_id: '2' }, online: { online_status: '0' } }] }],
    ['outfit_member?outfit_id=20', { outfit_member_list: [
      { character_id: '3', character: { name: { first: 'Ann' }, faction_id: '3' }, online: { online_status: '1' } },
      { character_id: '2', character: { name: { first: 'Zed' }, faction_id: '2' }, online: { online_status: '1' } }] }],
    ['characters_online_status', { characters_online_status_list: [{ character_id: '5', online_status: '1' }] }],
  ]);
  const r = await buildRoster(client(f), { characterName: 'Sigi9', extraOutfits: ['DIGT'], manualPlayers: [{ id: '5', name: 'Solo', faction: 1 }] });
  assert.deepStrictEqual(r.errors, []);
  assert.strictEqual(r.members.length, 5 - 1); // Sigi9, Zed, Ann, Solo
  assert.deepStrictEqual(r.members.filter(m => m.online).length, 4);
  const zed = r.members.find(m => m.name === 'Zed');
  assert.deepStrictEqual(zed.sources, ['[OWN]', '[DIGT]']);
  assert.ok(zed.online);
  assert.ok(r.members.find(m => m.name === 'Sigi9').self);
  assert.strictEqual(r.outfits.length, 2);
});

test('Roster: unbekannter Charakter -> Fehlermeldung statt Absturz', async () => {
  const r = await buildRoster(client(mockFetch([])), { characterName: 'Nobody', extraOutfits: [], manualPlayers: [] });
  assert.match(r.errors[0], /nicht gefunden/);
});

test('searchPrefix: ^-Filter, Join auf Outfit-Tag, Fallback ohne Join', async () => {
  const f = mockFetch([['c:join', () => new Error('join kaputt')], ['character?name.first_lower=^co69', { character_list: [{ character_id: '9', name: { first: 'co69la3' }, faction_id: '3' }] }]]);
  const r = await client(f).searchPrefix('CO69');
  assert.deepStrictEqual(r, [{ id: '9', name: 'co69la3', faction: 3, tag: '' }]);
  assert.ok(f.calls[0].includes('name.first_lower=^co69') && f.calls[0].includes('outfit_member_extended'));
  const f2 = mockFetch([['character?', { character_list: [{ character_id: '9', name: { first: 'co69la3' }, faction_id: '3', outfit: { alias: 'DIGT' } }] }]]);
  assert.strictEqual((await client(f2).findCharacterFull('[DIGT] co69la3')).tag, 'DIGT');
  assert.ok(f2.calls[0].includes('name.first_lower=co69la3&'));
});

test('Leere Service-ID = öffentliche ID s:example, gebremst auf 8 Abfragen/Minute', async () => {
  assert.strictEqual(effectiveServiceId(''), PUBLIC_SERVICE_ID);
  assert.strictEqual(effectiveServiceId('Sigi9'), 's:Sigi9');
  let now = 0; const slept = [], waits = [];
  const f = mockFetch([]);
  const c = createClient({ serviceId: '', fetchImpl: f, retries: 0, nowImpl: () => now, sleepImpl: async ms => { slept.push(ms); now += ms; }, onWait: s => waits.push(s) });
  assert.strictEqual(c.limit, 8);
  for (let i = 0; i < 8; i++) await c.get('character', { a: i });
  assert.strictEqual(slept.length, 0, 'die ersten 8 laufen sofort');
  await c.get('character', { a: 9 });
  assert.strictEqual(slept.length, 1, 'die 9. wartet, bis eine Minute um ist');
  assert.ok(slept[0] >= 59000 && slept[0] <= 61000);
  assert.ok(waits[0] >= 59 && waits[0] <= 61);
  assert.match(f.calls[0], /census\.daybreakgames\.com\/s:example\/get\/ps2\/character/);
  assert.strictEqual(f.calls.length, 9);
});

test('Eigene Service-ID: keine Selbstbremse', async () => {
  let slept = 0;
  const c = createClient({ serviceId: 'Sigi9', fetchImpl: mockFetch([]), retries: 0, sleepImpl: async () => { slept++; } });
  assert.strictEqual(c.limit, 0);
  for (let i = 0; i < 25; i++) await c.get('character', { a: i });
  assert.strictEqual(slept, 0);
});

test('findByNames: alle Namen in EINER Anfrage (kommagetrennt), mit Outfit-Tag', async () => {
  const f = mockFetch([['character?', { character_list: [
    { character_id: '9', name: { first: 'Ch40sX3n' }, faction_id: '2', outfit: { alias: 'GNVS' } },
    { character_id: '8', name: { first: 'Kaytar' }, faction_id: '2', outfit: { alias: 'DWHQ' } },
  ] }]]);
  const list = await client(f).findByNames(['Ch40sX3n', 'kaytar', 'KAYTAR', 'x']);
  assert.strictEqual(f.calls.length, 1);
  assert.match(f.calls[0], /name\.first_lower=ch40sx3n,kaytar&/);   // Komma unkodiert, doppelte/zu kurze Namen entfallen
  assert.deepStrictEqual(list.map(c => [c.name, c.tag]), [['Ch40sX3n', 'GNVS'], ['Kaytar', 'DWHQ']]);
  assert.deepStrictEqual(await client(mockFetch([])).findByNames([]), []);
});

test('Roster: Charakter→Outfit und Tag→Outfit werden gemerkt, ein weiterer Abruf braucht nur noch die Mitgliederlisten', async () => {
  const calls = [];
  const f = async url => {
    calls.push(url);
    const body = url.includes('character?') ? { character_list: [{ character_id: '1', name: { first: 'Sigi9' }, faction_id: '2' }] }
      : url.includes('outfit_member?character_id') ? { outfit_member_list: [{ outfit_id: '10' }] }
      : url.includes('outfit?outfit_id') ? { outfit_list: [{ outfit_id: '10', name: 'Own', alias: 'OWN' }] }
      : url.includes('outfit?alias_lower') ? { outfit_list: [{ outfit_id: '20', name: 'Digits', alias: 'DIGT' }] }
      : { outfit_member_list: [{ character_id: '1', character: { name: { first: 'Sigi9' }, faction_id: '2' }, online: { online_status: '1' } }] };
    return { ok: true, status: 200, json: async () => body };
  };
  const c = createClient({ serviceId: 'Sigi9', fetchImpl: f, retries: 0 });
  const cache = {};
  const cfg = { characterName: 'Sigi9', extraOutfits: ['DIGT'], manualPlayers: [] };
  await buildRoster(c, cfg, cache);
  const first = calls.length;
  assert.strictEqual(first, 6);          // Charakter, Outfit-ID, Outfit, Mitglieder, Tag-Suche, Mitglieder
  await buildRoster(c, cfg, cache);
  assert.strictEqual(calls.length - first, 2, 'nur noch die zwei Mitgliederlisten');
  await buildRoster(c, cfg);             // ohne Cache wie bisher
  assert.strictEqual(calls.length - first - 2, 6);
});

test('Waffennamen in einer Anfrage', async () => {
  const f = mockFetch([['item?', { item_list: [{ item_id: '80', name: { en: 'NS-11A' } }, { item_id: '81', name: { en: 'Gauss SAW' } }, { item_id: '82' }] }]]);
  const names = await client(f).getItemNames(['80', '81', '82', '80', '0', 'x']);
  assert.deepStrictEqual(names, { 80: 'NS-11A', 81: 'Gauss SAW' });
  assert.strictEqual(f.calls.length, 1);
  assert.match(f.calls[0], /item\?item_id=80,81,82&c:show=item_id,name\.en/);
  assert.deepStrictEqual(await client(mockFetch([])).getItemNames([]), {});
});

test('Gegner-Infos, Lifetime-K/T, XP-Namen', async () => {
  const f = mockFetch([
    ['characters_stat_history?', { characters_stat_history_list: [
      { character_id: '5', stat_name: 'kills', all_time: '1200' }, { character_id: '5', stat_name: 'deaths', all_time: '600' },
      { character_id: '6', stat_name: 'kills', all_time: '10' }, { character_id: '7', stat_name: 'kills', all_time: 'x' }] }],
    ['experience?', { experience_list: [{ experience_id: '4', description: 'Heal Player' }, { experience_id: '7', description: 'Revive' }] }],
    ['character?', { character_list: [{ character_id: '5', name: { first: 'Foo' }, faction_id: '3', outfit: { alias: 'TAG' } }] }],
  ]);
  const c = client(f);
  assert.deepStrictEqual(await c.getCharactersInfo(['5', '5', 'x']), { 5: { id: '5', name: 'Foo', faction: 3, tag: 'TAG' } });
  assert.deepStrictEqual(await c.getLifetimeStats(['5', '6', '7']), { 5: { kills: 1200, deaths: 600 }, 6: { kills: 10 } });
  assert.deepStrictEqual(await c.getExperienceNames(['4', '7']), { 4: 'Heal Player', 7: 'Revive' });
  assert.match(f.calls[1], /characters_stat_history\?character_id=5,6,7&stat_name=kills,deaths/);
});
