'use strict';
// Census REST-Helfer: Charakter/Outfit-Suche, Mitgliederliste mit Online-Status.
// Es gibt in Census KEINE Squad-/Platoon-Daten – deshalb Outfit-Roster + manuelles Anklicken.

const BASE = 'https://census.daybreakgames.com';

// Verifizierte Loadout-IDs (aus der Census-Ausgabe des Users)
const FACTION_LOADOUTS = {
  2: { infiltrator: 1,  lightassault: 3,  medic: 4,  engineer: 5,  heavy: 6,  max: 7  }, // NC
  3: { infiltrator: 8,  lightassault: 10, medic: 11, engineer: 12, heavy: 13, max: 14 }, // TR
  1: { infiltrator: 15, lightassault: 17, medic: 18, engineer: 19, heavy: 20, max: 21 }, // VS
  4: { infiltrator: 28, lightassault: 29, medic: 30, engineer: 31, heavy: 32, max: 45 }, // NSO
};
const LOADOUT_CLASS = {};
for (const lo of Object.values(FACTION_LOADOUTS)) {
  for (const [cls, id] of Object.entries(lo)) LOADOUT_CLASS[id] = cls;
}
const CLASSES = ['medic', 'heavy', 'engineer', 'infiltrator', 'lightassault', 'max'];

function classOf(loadoutId) {
  return LOADOUT_CLASS[Number(loadoutId)] || 'unknown';
}

// Öffentliche Standard-ID von Daybreak: braucht keine Anmeldung, ist aber auf 10 Anfragen/Minute pro IP begrenzt.
const PUBLIC_SERVICE_ID = 's:example';
const PUBLIC_LIMIT_PER_MIN = 8;   // etwas unter dem Limit, damit nichts abgelehnt wird

function normalizeServiceId(id) {
  const s = String(id || '').trim();
  if (!s) return '';
  return s.startsWith('s:') ? s : 's:' + s;
}

// Leere Eingabe = öffentliche ID
function effectiveServiceId(id) {
  return normalizeServiceId(id) || PUBLIC_SERVICE_ID;
}

function chunk(arr, n) {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

const JOIN_MEMBERS =
  "character^on:character_id^to:character_id^show:name.first'faction_id^inject_at:character," +
  'characters_online_status^on:character_id^to:character_id^show:online_status^inject_at:online';

// maxPerMinute: Obergrenze für Anfragen pro Minute (Standard: 8 bei der öffentlichen ID, sonst unbegrenzt).
// Wird sie erreicht, wartet der Client, statt Anfragen abzusenden, die abgelehnt würden. onWait(sekunden) meldet das Warten.
function createClient({
  serviceId, fetchImpl, timeoutMs = 15000, retries = 1, retryDelayMs = 600,
  maxPerMinute, onWait = null, nowImpl = Date.now, sleepImpl = ms => new Promise(r => setTimeout(r, ms)),
} = {}) {
  const sid = effectiveServiceId(serviceId);
  const doFetch = fetchImpl || globalThis.fetch;
  if (!doFetch) throw new Error('fetch nicht verfügbar');
  const limit = maxPerMinute !== undefined ? maxPerMinute : (sid === PUBLIC_SERVICE_ID ? PUBLIC_LIMIT_PER_MIN : 0);
  const stamps = [];
  const stats = { requests: 0, waitedMs: 0 };

  async function throttle() {
    if (!limit) return;
    for (;;) {
      const now = nowImpl();
      while (stamps.length && now - stamps[0] >= 60000) stamps.shift();
      if (stamps.length < limit) { stamps.push(now); return; }
      const wait = 60000 - (now - stamps[0]) + 50;
      if (onWait) onWait(Math.ceil(wait / 1000));
      stats.waitedMs += wait;
      await sleepImpl(wait);
    }
  }

  async function once(url) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await doFetch(url, { signal: ctl.signal });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const json = await res.json();
      if (json && json.error) throw new Error('Census: ' + json.error);
      return json;
    } catch (e) {
      if (e && e.name === 'AbortError') throw new Error('Zeitüberschreitung (' + timeoutMs / 1000 + 's)');
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  async function get(collection, params = {}) {
    const qs = Object.entries(params).map(([k, v]) => k + '=' + v).join('&');
    const url = `${BASE}/${sid}/get/ps2/${collection}?${qs}`;
    let lastErr;
    for (let i = 0; i <= retries; i++) {
      try {
        await throttle();
        stats.requests++;
        return await once(url);
      } catch (e) {
        lastErr = e;
        if (i < retries) await new Promise(r => setTimeout(r, retryDelayMs));
      }
    }
    throw lastErr;
  }

  // ---- Charakter ----
  async function findCharacter(name) {
    const lower = encodeURIComponent(String(name || '').trim().toLowerCase());
    if (!lower) return null;
    const j = await get('character', {
      'name.first_lower': lower,
      'c:show': 'character_id,name.first,faction_id',
      'c:limit': 1,
    });
    const c = (j.character_list || [])[0];
    if (!c) return null;
    return { id: c.character_id, name: c.name && c.name.first, faction: Number(c.faction_id) || 0 };
  }

  async function getCharacterOutfitId(characterId) {
    const j = await get('outfit_member', { character_id: characterId, 'c:show': 'outfit_id,character_id' });
    const m = (j.outfit_member_list || [])[0];
    return m ? m.outfit_id : null;
  }

  // ---- Outfit ----
  function parseOutfit(o) {
    return {
      id: o.outfit_id,
      name: o.name || '',
      alias: o.alias || '',
      memberCount: Number(o.member_count) || 0,
    };
  }

  async function getOutfitById(outfitId) {
    const j = await get('outfit', { outfit_id: outfitId, 'c:show': 'outfit_id,name,alias,member_count' });
    const o = (j.outfit_list || [])[0];
    return o ? parseOutfit(o) : null;
  }

  async function findOutfitByTag(tag) {
    const t = encodeURIComponent(String(tag || '').trim().toLowerCase().replace(/^\[|\]$/g, ''));
    if (!t) return null;
    const j = await get('outfit', { alias_lower: t, 'c:show': 'outfit_id,name,alias,member_count', 'c:limit': 1 });
    const o = (j.outfit_list || [])[0];
    return o ? parseOutfit(o) : null;
  }

  // ---- Online-Status ----
  async function getOnline(ids) {
    const map = new Map();
    for (const part of chunk(ids, 100)) {
      const j = await get('characters_online_status', { character_id: part.join(','), 'c:limit': 100 });
      for (const r of j.characters_online_status_list || []) {
        map.set(r.character_id, String(r.online_status) !== '0');
      }
    }
    return map;
  }

  // ---- Mitglieder ----
  function parseJoinedMember(m) {
    const ch = m.character || {};
    const name = ch.name && ch.name.first;
    return {
      id: m.character_id,
      name: name || '',
      faction: Number(ch.faction_id) || 0,
      online: m.online ? String(m.online.online_status) !== '0' : false,
    };
  }

  async function getOutfitMembers(outfitId) {
    try {
      const j = await get('outfit_member', { outfit_id: outfitId, 'c:limit': 1000, 'c:join': JOIN_MEMBERS });
      const list = j.outfit_member_list || [];
      const members = list.map(parseJoinedMember);
      if (list.length && members.every(m => !m.name)) throw new Error('Join lieferte keine Namen');
      return { members: members.filter(m => m.name), via: 'join' };
    } catch (joinErr) {
      // Fallback: ohne Join, in Blöcken
      const j = await get('outfit_member', { outfit_id: outfitId, 'c:limit': 1000, 'c:show': 'character_id' });
      const ids = (j.outfit_member_list || []).map(m => m.character_id);
      const members = [];
      for (const part of chunk(ids, 100)) {
        const r = await get('character', {
          character_id: part.join(','),
          'c:show': 'character_id,name.first,faction_id',
          'c:limit': 100,
        });
        for (const c of r.character_list || []) {
          members.push({
            id: c.character_id,
            name: (c.name && c.name.first) || '',
            faction: Number(c.faction_id) || 0,
            online: false,
          });
        }
      }
      let onlineNote = null;
      try {
        const on = await getOnline(members.map(m => m.id));
        for (const m of members) m.online = !!on.get(m.id);
      } catch (e) {
        onlineNote = 'Online-Status nicht abrufbar: ' + e.message;
      }
      return { members: members.filter(m => m.name), via: 'fallback', note: onlineNote, joinError: joinErr.message };
    }
  }

  // ---- Suche mit Outfit-Tag (für den Screenshot-Import) ----
  const JOIN_OUTFIT = 'outfit_member_extended^on:character_id^to:character_id^inject_at:outfit^show:alias';

  function parseCharWithOutfit(c) {
    return {
      id: c.character_id,
      name: (c.name && c.name.first) || '',
      faction: Number(c.faction_id) || 0,
      tag: (c.outfit && c.outfit.alias) || '',
    };
  }

  async function searchCharacters(filterKey, filterValue, limit) {
    const base = { [filterKey]: filterValue, 'c:show': 'character_id,name.first,faction_id', 'c:limit': limit };
    let j;
    try {
      j = await get('character', { ...base, 'c:join': JOIN_OUTFIT });
    } catch (e) {
      j = await get('character', base); // Join nicht verfügbar -> ohne Tag
    }
    return (j.character_list || []).map(parseCharWithOutfit).filter(c => c.name);
  }

  // Spieler, deren Name mit `prefix` beginnt (Census: ^ = "beginnt mit")
  function searchPrefix(prefix, limit = 50) {
    const p = encodeURIComponent(String(prefix || '').toLowerCase().replace(/[^a-z0-9]/g, ''));
    if (p.length < 2) return Promise.resolve([]);
    return searchCharacters('name.first_lower', '^' + p, limit);
  }

  // Mehrere Namen auf einmal nachschlagen (Census: name.first_lower=a,b,c) – EINE Anfrage statt einer pro Name.
  // Liefert nur exakte Treffer (mit Outfit-Tag).
  async function findByNames(names, chunkSize = 40) {
    const list = [...new Set((names || []).map(n => String(n || '').toLowerCase().replace(/[^a-z0-9]/g, '')).filter(n => n.length >= 3))];
    const out = [];
    for (const part of chunk(list, chunkSize)) {
      out.push(...await searchCharacters('name.first_lower', part.join(','), part.length + 5));
    }
    return out;
  }

  async function findCharacterFull(name) {
    const n = encodeURIComponent(String(name || '').trim().toLowerCase().replace(/^\[[^\]]*\]\s*/, ''));
    if (!n) return null;
    const list = await searchCharacters('name.first_lower', n, 1);
    return list[0] || null;
  }

  // Waffennamen für die Session-Statistik: item_id -> Name (eine Anfrage pro 40 IDs)
  async function getItemNames(ids) {
    const list = [...new Set((ids || []).map(String).filter(i => /^\d+$/.test(i) && i !== '0'))];
    const out = {};
    for (const part of chunk(list, 40)) {
      const j = await get('item', { item_id: part.join(','), 'c:show': 'item_id,name.en', 'c:limit': part.length + 5 });
      for (const it of j.item_list || []) {
        const n = it.name && it.name.en;
        if (it.item_id && n) out[String(it.item_id)] = String(n);
      }
    }
    return out;
  }

  // Session-Statistik: Gegner nachschlagen (Name, Fraktion, Outfit-Tag) – eine Anfrage pro 40 IDs
  async function getCharactersInfo(ids) {
    const list = [...new Set((ids || []).map(String).filter(i => /^\d+$/.test(i) && i !== '0'))];
    const out = {};
    for (const part of chunk(list, 40)) {
      const base = { character_id: part.join(','), 'c:show': 'character_id,name.first,faction_id', 'c:limit': part.length + 5 };
      let j;
      try { j = await get('character', { ...base, 'c:join': JOIN_OUTFIT }); }
      catch (_) { j = await get('character', base); }
      for (const c of j.character_list || []) { const x = parseCharWithOutfit(c); if (x.name) out[x.id] = x; }
    }
    return out;
  }

  // Lebenslange Kills/Tode (stat_history, all_time) -> {id: {kills, deaths}}
  async function getLifetimeStats(ids) {
    const list = [...new Set((ids || []).map(String).filter(i => /^\d+$/.test(i) && i !== '0'))];
    const out = {};
    for (const part of chunk(list, 40)) {
      const j = await get('characters_stat_history', { character_id: part.join(','), stat_name: 'kills,deaths', 'c:show': 'character_id,stat_name,all_time', 'c:limit': part.length * 2 + 10 });
      for (const r of j.characters_stat_history_list || []) {
        const v = Number(r.all_time);
        if (!r.character_id || !isFinite(v)) continue;
        const o = out[r.character_id] || (out[r.character_id] = {});
        if (r.stat_name === 'kills') o.kills = v;
        else if (r.stat_name === 'deaths') o.deaths = v;
      }
    }
    return out;
  }

  // Beschreibungen der XP-Arten (experience_id -> "Heal Player" usw.)
  async function getExperienceNames(ids) {
    const list = [...new Set((ids || []).map(String).filter(i => /^\d+$/.test(i)))];
    const out = {};
    for (const part of chunk(list, 40)) {
      const j = await get('experience', { experience_id: part.join(','), 'c:show': 'experience_id,description', 'c:limit': part.length + 5 });
      for (const e of j.experience_list || []) if (e.experience_id && e.description) out[String(e.experience_id)] = String(e.description);
    }
    return out;
  }

  return {
    get, getItemNames, getCharactersInfo, getLifetimeStats, getExperienceNames, findCharacter, getCharacterOutfitId, getOutfitById, findOutfitByTag,
    getOnline, getOutfitMembers, searchPrefix, findByNames, findCharacterFull,
    stats, limit,
  };
}

module.exports = { createClient, classOf, normalizeServiceId, effectiveServiceId, PUBLIC_SERVICE_ID, PUBLIC_LIMIT_PER_MIN, CLASSES, LOADOUT_CLASS, FACTION_LOADOUTS, chunk };
