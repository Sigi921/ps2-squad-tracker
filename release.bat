@echo off
chcp 65001 >nul
cd /d "%~dp0"
title PS2 Squad Tracker - Neue Version veroeffentlichen

rem Aufruf:  release.bat 4.10.1      (oder ohne Zahl: dann wirst du gefragt)
rem Was passiert: Tests -> Version in package.json setzen -> Commit -> Tag v4.10.1 -> Push.
rem GitHub baut danach selbst Setup, portable EXE, AppImage und tar.gz und legt sie ins Release.

where git >nul 2>nul
if errorlevel 1 ( echo Git fehlt. Bitte von https://git-scm.com installieren. & pause & exit /b 1 )
where node >nul 2>nul
if errorlevel 1 ( echo Node.js fehlt. Bitte von https://nodejs.org installieren. & pause & exit /b 1 )

findstr /c:"DEIN-GITHUB-NAME" package.json >nul
if not errorlevel 1 (
  echo In package.json steht noch DEIN-GITHUB-NAME. Bitte erst deinen GitHub-Namen eintragen
  echo ^(siehe ANLEITUNG-GITHUB.md, Schritt 3^).
  pause
  exit /b 1
)

for /f "delims=" %%v in ('node -p "require('./package.json').version"') do set CURRENT=%%v
echo Aktuelle Version: %CURRENT%

set NEWV=%~1
if "%NEWV%"=="" set /p NEWV=Neue Version (z.B. 4.10.1):
if "%NEWV%"=="" ( echo Keine Version angegeben. & pause & exit /b 1 )
if "%NEWV:~0,1%"=="v" set NEWV=%NEWV:~1%

git rev-parse -q --verify "refs/tags/v%NEWV%" >nul 2>nul
if not errorlevel 1 ( echo Den Tag v%NEWV% gibt es schon. Bitte eine hoehere Versionsnummer nehmen. & pause & exit /b 1 )

echo.
echo Tests laufen ...
call npm test
if errorlevel 1 ( echo Tests fehlgeschlagen - Abbruch. & pause & exit /b 1 )

call npm version %NEWV% --no-git-tag-version --allow-same-version
if errorlevel 1 ( echo Version konnte nicht gesetzt werden. & pause & exit /b 1 )

git add -A
git diff --cached --quiet
if errorlevel 1 (
  git commit -m "Version %NEWV%"
  if errorlevel 1 ( echo Commit fehlgeschlagen. & pause & exit /b 1 )
) else (
  echo Keine Aenderungen zu speichern - es wird nur der Tag gesetzt.
)
git tag v%NEWV%
git push origin HEAD
if errorlevel 1 ( echo Push fehlgeschlagen. & pause & exit /b 1 )
git push origin v%NEWV%
if errorlevel 1 ( echo Tag-Push fehlgeschlagen. & pause & exit /b 1 )

echo.
echo Fertig! Version %NEWV% ist hochgeladen. GitHub baut jetzt die Dateien:
echo   Fortschritt: Reiter "Actions" in deinem Repository (dauert etwa 5-10 Minuten)
echo   Danach finden Nutzer die Version unter "Releases" und das Programm bietet das Update an.
pause
