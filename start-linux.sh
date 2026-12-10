#!/usr/bin/env bash
# PS2 Squad Tracker unter Linux starten (aus dem Quellcode)
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then echo "Node.js fehlt (z. B. 'sudo apt install nodejs npm')."; exit 1; fi
if ! node scripts/check-deps.js; then echo "Abhaengigkeiten werden installiert ..."; npm install || exit 1; fi
# --no-sandbox: Chromiums SUID-Sandbox ist bei per npm installiertem Electron meist nicht eingerichtet
exec npx electron . --no-sandbox "$@"
