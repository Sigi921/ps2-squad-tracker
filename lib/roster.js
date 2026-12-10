'use strict';
// Baut die Spielerliste: eigenes Outfit (automatisch), Zusatz-Outfits (Tag), einzeln hinzugefügte Spieler.

// cache (optional, nur im Speicher): merkt sich Charakter→Outfit und Tag→Outfit eine Stunde lang, damit ein Abruf nur noch
// 1 Anfrage pro Outfit braucht statt 3-4 (wichtig bei der öffentlichen Service-ID mit 10 Anfragen/Minute).
const CACHE_TTL_MS = 60 * 60 * 1000;

async function buildRoster(client, cfg, cache = null) {
  const memo = async (key, fn) => {
    const hit = cache && cache[key];
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.v;
    const v = await fn();
    if (cache && v) cache[key] = { v, at: Date.now() };
    return v;
  };
  const errors = [];
  const notes = [];
  const outfits = [];
  const byId = new Map();

  function add(m, source, extra = {}) {
    const ex = byId.get(m.id);
    if (ex) {
      if (!ex.sources.includes(source)) ex.sources.push(source);
      ex.online = ex.online || m.online;
      return;
    }
    byId.set(m.id, { id: m.id, name: m.name, faction: m.faction, online: !!m.online, sources: [source], ...extra });
  }

  async function loadOutfit(outfit, label) {
    const res = await client.getOutfitMembers(outfit.id);
    if (res.via === 'fallback') notes.push(`Outfit ${outfit.alias || outfit.name}: Join-Abfrage ging nicht (${res.joinError}), Fallback genutzt.`);
    if (res.note) notes.push(res.note);
    outfits.push({ ...outfit, label, count: res.members.length });
    const tag = outfit.alias ? '[' + outfit.alias + ']' : outfit.name;
    for (const m of res.members) add(m, tag, { self: false });
  }

  // 1) Eigenes Outfit über den Charakternamen
  let self = null;
  if (cfg.characterName) {
    try {
      self = await memo('char:' + String(cfg.characterName).toLowerCase(), () => client.findCharacter(cfg.characterName));
      if (!self) {
        errors.push(`Charakter „${cfg.characterName}“ nicht gefunden.`);
      } else {
        const oid = await memo('oid:' + self.id, () => client.getCharacterOutfitId(self.id));
        if (!oid) {
          errors.push(`„${self.name}“ ist in keinem Outfit.`);
        } else {
          const outfit = await memo('outfit:' + oid, () => client.getOutfitById(oid));
          if (outfit) await loadOutfit(outfit, 'Eigenes Outfit');
        }
      }
    } catch (e) {
      errors.push('Eigenes Outfit: ' + e.message);
    }
  }

  // 2) Zusatz-Outfits
  for (const tag of cfg.extraOutfits || []) {
    try {
      const outfit = await memo('tag:' + String(tag).toLowerCase(), () => client.findOutfitByTag(tag));
      if (!outfit) errors.push(`Outfit [${tag}] nicht gefunden.`);
      else await loadOutfit(outfit, 'Zusatz-Outfit');
    } catch (e) {
      errors.push(`Outfit [${tag}]: ${e.message}`);
    }
  }

  // 3) Einzelne Spieler
  const manual = cfg.manualPlayers || [];
  if (manual.length) {
    let on = new Map();
    try { on = await client.getOnline(manual.map(p => p.id)); }
    catch (e) { notes.push('Online-Status Einzelspieler: ' + e.message); }
    for (const p of manual) add({ ...p, online: !!on.get(p.id) }, 'Einzeln');
  }

  if (self && byId.has(self.id)) byId.get(self.id).self = true;

  const members = [...byId.values()].sort((a, b) =>
    (b.online - a.online) || a.name.toLowerCase().localeCompare(b.name.toLowerCase()));

  return { members, outfits, errors, notes, self, at: Date.now() };
}

module.exports = { buildRoster };
