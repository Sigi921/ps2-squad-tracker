// Namensabgleich: Text (OCR) einem bekannten Spieler zuordnen. Tolerant gegenüber OCR-Verwechslungen.
// UMD: läuft in Node (Hauptprozess + Tests) und im Browser.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Plates = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // OCR verwechselt gern ähnliche Zeichen. Vor dem Vergleich werden sie vereinheitlicht.
  const FOLD = { 0: 'o', 1: 'l', i: 'l', '|': 'l', '!': 'l', 5: 's', $: 's', 2: 'z', 8: 'b' };
  function fold(s) {
    let t = String(s || '').toLowerCase().replace(/rn/g, 'm').replace(/vv/g, 'w');
    let out = '';
    for (const ch of t) {
      if (FOLD[ch]) out += FOLD[ch];
      else if (/[a-z0-9]/.test(ch)) out += ch;
    }
    return out;
  }

  function lev(a, b) {
    const m = a.length, n = b.length;
    if (!m) return n;
    if (!n) return m;
    let prev = new Array(n + 1), cur = new Array(n + 1);
    for (let j = 0; j <= n; j++) prev[j] = j;
    for (let i = 1; i <= m; i++) {
      cur[0] = i;
      for (let j = 1; j <= n; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      [prev, cur] = [cur, prev];
    }
    return prev[n];
  }

  // Erlaubte Abweichung (Zeichen) je Namenslänge. Kurze Namen müssen exakt am Ende des Textes stehen.
  const allowed = n => (n <= 4 ? 0 : Math.floor(n / 4));

  // Text: "[TAG] Titel Name" oder nur "Name" (Tag/Titel optional, Leerzeichen gehen bei OCR oft verloren).
  // names: [{id, name}]. Ergebnis: bester eindeutiger Treffer oder null.
  function matchPlate(text, names) {
    // Tag in Klammern (auch kaputt erkannt wie "(0wHg)") und Zeichen davor entfernen
    let rest = String(text || '').replace(/[\[(][^\])]*[\])]/g, ' ');
    rest = rest.replace(/[\[\](){}]/g, ' ');
    const T = fold(rest);
    if (T.length < 3) return null;
    const scored = [];
    for (const c of names || []) {
      const n = fold(c.name);
      if (n.length < 3 || T.length < n.length - 1) continue;
      const tol = allowed(n.length);
      let best = Infinity;
      for (let len = n.length - tol; len <= n.length + tol; len++) {
        if (len < 3 || len > T.length) continue;
        // am Textende (Name steht hinten)
        const tail = T.slice(T.length - len);
        best = Math.min(best, lev(n, tail));
        if (n.length > 4) {
          // irgendwo im Text (z. B. wenn rechts noch ein Zeichen vom Symbol erkannt wurde)
          for (let s = 0; s + len <= T.length - 1; s++) best = Math.min(best, lev(n, T.slice(s, s + len)) + 0.5);
        }
      }
      if (best <= tol) scored.push({ id: c.id, name: c.name, dist: best, score: 1 - best / n.length });
    }
    if (!scored.length) return null;
    scored.sort((a, b) => a.dist - b.dist || b.name.length - a.name.length);
    // mehrdeutig (zwei verschiedene Spieler gleich gut) -> lieber nichts
    if (scored.length > 1 && scored[1].dist === scored[0].dist && scored[1].id !== scored[0].id && scored[1].name.length === scored[0].name.length) return null;
    return scored[0];
  }

  return { fold, lev, matchPlate };
});
