@echo off
chcp 65001 >nul
cd /d "%~dp0"
title PS2 Squad Tracker - EXE bauen

echo ============================================================
echo  PS2 Squad Tracker: baut Setup-EXE (Installer) und portable EXE
echo  (nur lokal zum Testen; fuer Updates nutzt du release.bat)
echo  Keine Admin-Rechte noetig.
echo ============================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js wurde nicht gefunden. Bitte von https://nodejs.org installieren.
  pause
  exit /b 1
)

rem Ohne Admin-Rechte kann electron-builder sonst am Code-Signing-Paket scheitern (Symlinks)
set CSC_IDENTITY_AUTO_DISCOVERY=false

rem Immer pruefen, ob alle Pakete da sind (sonst fehlen sie in der EXE: "Cannot find module")
node scripts\check-deps.js
if errorlevel 1 (
  echo Pakete werden installiert/aktualisiert ...
  call npm install
  if errorlevel 1 (
    echo Installation fehlgeschlagen.
    pause
    exit /b 1
  )
)

echo Baue Setup und portable EXE ... das dauert einige Minuten.
call npx electron-builder --win nsis portable --x64 --publish never
if errorlevel 1 (
  echo.
  echo Das Bauen ist fehlgeschlagen. Die Meldung oben zeigt den Grund.
  pause
  exit /b 1
)

node scripts\verify-package.js dist\win-unpacked\resources\app.asar
if errorlevel 1 (
  pause
  exit /b 1
)

echo.
echo Fertig. Im Ordner "dist" liegen:
dir /b dist\*.exe
echo.
echo  *Setup*.exe     = Installer (installiert nur fuer dich, ohne Admin; Updates kommen dann ueber das Programm)
echo  *portable.exe   = ohne Installation startbar (Updates: neue Version erkennen, Datei dann ersetzen)
echo Einstellungen liegen unter %%APPDATA%%\ps2-squad-tracker
pause
