@echo off
chcp 65001 >nul
cd /d "%~dp0"
rem Traegt deinen GitHub-Namen in package.json und install-linux.sh ein (einmalig).
where node >nul 2>nul
if errorlevel 1 ( echo Node.js fehlt. Bitte von https://nodejs.org installieren. & pause & exit /b 1 )
set /p GHNAME=Dein GitHub-Benutzername:
set /p GHREPO=Name des Repositorys (Enter = ps2-squad-tracker):
if "%GHREPO%"=="" set GHREPO=ps2-squad-tracker
node scripts\set-repo.js %GHNAME% %GHREPO%
pause
