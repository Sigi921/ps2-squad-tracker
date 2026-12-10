@echo off
chcp 65001 >nul
cd /d "%~dp0"
title PS2 Squad Tracker

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js wurde nicht gefunden. Bitte von https://nodejs.org installieren.
  pause
  exit /b 1
)

rem Prueft, ob alle Pakete aus package.json da sind (auch nach einem Update mit neuen Paketen)
node scripts\check-deps.js
if errorlevel 1 (
  echo Abhaengigkeiten werden installiert ...
  call npm install
  if errorlevel 1 (
    echo Installation fehlgeschlagen.
    pause
    exit /b 1
  )
)

echo Starte PS2 Squad Tracker ...
call npx electron .
if errorlevel 1 pause
