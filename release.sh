#!/usr/bin/env bash
# Neue Version veroeffentlichen:  ./release.sh 4.10.1
# Tests -> Version in package.json -> Commit -> Tag v4.10.1 -> Push. GitHub baut danach alle Dateien selbst.
cd "$(dirname "$0")" || exit 1
command -v git >/dev/null || { echo "Git fehlt."; exit 1; }
command -v node >/dev/null || { echo "Node.js fehlt."; exit 1; }
if grep -q "DEIN-GITHUB-NAME" package.json; then echo "In package.json steht noch DEIN-GITHUB-NAME (siehe ANLEITUNG-GITHUB.md, Schritt 3)."; exit 1; fi
echo "Aktuelle Version: $(node -p "require('./package.json').version")"
NEWV="${1:-}"; [ -n "$NEWV" ] || read -r -p "Neue Version (z. B. 4.10.1): " NEWV
NEWV="${NEWV#v}"; [ -n "$NEWV" ] || { echo "Keine Version angegeben."; exit 1; }
git rev-parse -q --verify "refs/tags/v$NEWV" >/dev/null && { echo "Den Tag v$NEWV gibt es schon."; exit 1; }
npm test || { echo "Tests fehlgeschlagen - Abbruch."; exit 1; }
npm version "$NEWV" --no-git-tag-version --allow-same-version || exit 1
git add -A
if ! git diff --cached --quiet; then git commit -m "Version $NEWV" || { echo "Commit fehlgeschlagen."; exit 1; }; else echo "Keine Aenderungen zu speichern - es wird nur der Tag gesetzt."; fi
git tag "v$NEWV" && git push origin HEAD && git push origin "v$NEWV" || { echo "Push fehlgeschlagen."; exit 1; }
echo; echo "Fertig! GitHub baut jetzt (Reiter 'Actions'), danach liegt Version $NEWV unter 'Releases'."
