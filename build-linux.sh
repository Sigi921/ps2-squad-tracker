#!/usr/bin/env bash
# Baut unter Linux ein AppImage und ein tar.gz im Ordner dist/ (nur lokal zum Testen; Releases baut GitHub)
cd "$(dirname "$0")" || exit 1
command -v node >/dev/null 2>&1 || { echo "Node.js fehlt."; exit 1; }
node scripts/check-deps.js || npm install || exit 1
npx electron-builder --linux AppImage tar.gz --x64 --publish never || exit 1
node scripts/verify-package.js dist/linux-unpacked/resources/app.asar || exit 1
echo; echo "Fertig:"; ls -1 dist/*.AppImage dist/*.tar.gz 2>/dev/null
echo "Installieren: ./install-linux.sh   (nimmt das AppImage aus dist/)"
