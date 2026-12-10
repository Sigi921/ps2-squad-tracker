# Anleitung: PS2 Squad Tracker auf GitHub veröffentlichen und per Update verteilen

So läuft es später: Du änderst etwas am Programm → führst `release.bat 4.10.1` aus → GitHub baut Windows- und Linux-Dateien selbst → die Nutzer sehen im Programm oben „⬆ Update 4.10.1“ und klicken einmal. Niemand muss die EXE neu suchen.

Das Einrichten ist einmalig und dauert etwa 20 Minuten.

---

## Was du brauchst
- Ein **GitHub-Konto** (kostenlos, github.com).
- **Git** auf deinem Rechner (git-scm.com). Beim Installieren überall „Next“. Auf einem Rechner ohne Admin-Rechte bietet der Installer meines Wissens eine Installation nur für deinen Benutzer an; ob das bei dir klappt, musst du ausprobieren. Alternative ohne Git: Dateien im Browser hochladen (siehe unten „Ohne Git“), für neue Versionen musst du dann die Nummer in `package.json` selbst hochzählen und hochladen und danach auf GitHub unter Releases → „Draft a new release“ einen **neuen Tag** `v4.10.1` (gleiche Nummer wie in `package.json`) anlegen; das löst den Build aus.
- **Node.js** hast du schon (für das Programm selbst).

---

## Schritt 1: Repository anlegen
1. Auf github.com oben rechts **+ → New repository**.
2. Name: `ps2-squad-tracker` (anderer Name ist okay, merk ihn dir).
3. **Public** auswählen (wichtig, siehe Kasten unten).
4. **Kein** README, keine .gitignore, keine Lizenz anhaken – das Repository soll leer sein.
5. **Create repository**.

> **Warum öffentlich?** Das Programm fragt GitHub ohne Anmeldung nach neuen Versionen. Das geht nur bei öffentlichen Repositories. Bei einem privaten Repository würden die Nutzer „Kein Release gefunden“ sehen. Öffentlich heißt auch: Jeder kann den Quellcode lesen. Wenn dir das nicht recht ist, leg ein **zweites, öffentliches Repository nur für die fertigen Dateien** an (ohne Code) und trag dessen Namen in Schritt 2 ein. Dann muss der Workflow-Teil aus Schritt 5 allerdings anders gelöst werden, sag mir Bescheid, dann baue ich das um.

---

## Schritt 2: Deinen Namen eintragen
Im Projektordner **`github-einrichten.bat`** doppelklicken, GitHub-Benutzernamen und Repo-Namen eingeben. Das trägt beides in `package.json` und `install-linux.sh` ein.

(Von Hand geht es auch: In `package.json` überall `DEIN-GITHUB-NAME` ersetzen, im Block `build → publish`, bei `repository` und `homepage`; in `install-linux.sh` oben bei `REPO=`.)

Solange dort noch `DEIN-GITHUB-NAME` steht, zeigt das Programm „Update-Quelle noch nicht eingerichtet“ und `release.bat` bricht ab.

---

## Schritt 3: Projekt zum ersten Mal hochladen
Im Projektordner ein Terminal öffnen (Adresszeile des Explorers: `cmd` tippen, Enter) und der Reihe nach:

```
git init -b main
git add -A
git commit -m "Erste Version"
git remote add origin https://github.com/DEIN-NAME/ps2-squad-tracker.git
git push -u origin main
```

(`DEIN-NAME` durch deinen GitHub-Namen ersetzen.) Beim ersten Push öffnet sich ein Browserfenster zur GitHub-Anmeldung, einmal bestätigen.

Falls Git nach „Name und E-Mail“ fragt:

```
git config --global user.name "Dein Name"
git config --global user.email "deine@mail.de"
```

Im Browser siehst du jetzt alle Dateien im Repository. `node_modules` und `dist` werden absichtlich nicht hochgeladen (steht in `.gitignore`).

**Ohne Git:** Im leeren Repository auf „uploading an existing file“ klicken, den Projektordner (ohne `node_modules` und `dist`) hineinziehen, „Commit changes“. Der Ordner `.github` (versteckt, wird beim Ziehen eventuell nicht mitgenommen) muss dabei sein, sonst gibt es keine automatischen Builds.

---

## Schritt 4: Kurz prüfen, ob GitHub bauen darf
Repository → **Settings → Actions → General**. Unten bei **Workflow permissions** sollte „Read and write permissions“ stehen. Normalerweise klappt es auch ohne, weil der Workflow die Rechte selbst anfordert; wenn später im Build „403“ oder „Resource not accessible“ steht, ist das die Stelle.

---

## Schritt 5: Erstes Release veröffentlichen
Im Projektordner:

```
release.bat 4.10.0
```

(Unter Linux: `./release.sh 4.10.0`.) Das Skript macht der Reihe nach: Tests laufen lassen → Version in `package.json` setzen → speichern (Commit) → Tag `v4.10.0` setzen → hochladen. Der **Tag** ist das Startsignal für GitHub.

Dann im Browser: Repository → Reiter **Actions**. Dort läuft „Release“:
1. `tests` (Tests laufen)
2. `release` (legt das Release an)
3. `build` zweimal parallel: Windows und Linux

Das dauert etwa 5 bis 10 Minuten. Wenn alles grün ist, findest du unter **Releases** (rechte Seite im Repository) die Version `v4.10.0` mit diesen Dateien:

| Datei | wofür |
|---|---|
| `PS2-Squad-Tracker-Setup-4.10.0.exe` | **Windows-Installer** (für die Nutzer) |
| `PS2-Squad-Tracker-4.10.0-portable.exe` | Windows ohne Installation |
| `latest.yml` und `*.blockmap` | Update-Infos, **nicht löschen** |
| `PS2-Squad-Tracker-4.10.0.AppImage` | Linux |
| `latest-linux.yml` | Update-Infos für Linux, **nicht löschen** |
| `PS2-Squad-Tracker-4.10.0.tar.gz` | Linux als Archiv |

---

## Schritt 6: Weitergeben
- **Windows:** Den Link zur Releases-Seite schicken (`https://github.com/DEIN-NAME/ps2-squad-tracker/releases/latest`). Die Nutzer laden die **Setup-EXE**, doppelklicken, fertig. Es braucht **keine Admin-Rechte**, installiert wird nur für den jeweiligen Benutzer. Die Setup-EXE ist die Variante mit Update-Funktion im Programm.
- **Linux:** `install-linux.sh` (liegt im Repository) herunterladen, ausführbar machen und starten:
  ```
  chmod +x install-linux.sh
  ./install-linux.sh
  ```
  Ohne AppImage im selben Ordner lädt das Skript das neueste Release von GitHub, legt es unter `~/.local/share/ps2-squad-tracker` ab und erstellt einen Startmenü-Eintrag. Danach aktualisiert sich das Programm selbst. (Es braucht `curl`; Entfernen mit `./install-linux.sh --uninstall`.)
- **Portable EXE / tar.gz:** Funktionieren ohne Installation, aktualisieren sich aber nicht selbst. Das Programm zeigt nur „Update verfügbar“ und öffnet den Download im Browser; alte Datei ersetzen, Einstellungen bleiben.

**Windows-Warnung (SmartScreen):** Die EXE ist nicht signiert (ein Zertifikat kostet Geld). Beim ersten Start kann Windows „Der Computer wurde durch Windows geschützt“ zeigen. Dann **„Weitere Informationen“ → „Trotzdem ausführen“**. Sag deinen Nutzern das vorher. Das Update im Programm funktioniert trotzdem.

---

## Später: neue Version veröffentlichen
1. Am Programm arbeiten, ausprobieren.
2. `release.bat 4.10.1` (immer eine **höhere** Nummer als vorher; Tag und Programmversion werden automatisch gleichgesetzt).
3. 5 bis 10 Minuten warten, bis die Actions grün sind.
4. Fertig. Beim nächsten Start (oder spätestens nach 6 Stunden, oder über „Jetzt nach Updates suchen“) sehen die Nutzer „⬆ Update 4.10.1“.

Was in den Release-Notizen („Was ist neu?“) steht, erzeugt GitHub automatisch aus deinen Commit-Nachrichten. Willst du eigene Texte, bearbeite das Release danach auf GitHub (Stift-Symbol).

**Update einmal selbst testen:** Version 4.10.0 per Setup-EXE installieren, dann `release.bat 4.10.1` ausführen, warten, installiertes Programm öffnen → Update-Knopf. Genau diesen Ablauf habe ich nur mit einem Schein-Server prüfen können (siehe unten), also bitte einmal echt durchspielen.

---

## Wenn etwas hakt
| Meldung / Problem | Ursache und Lösung |
|---|---|
| „Update-Quelle noch nicht eingerichtet“ | Schritt 2 fehlt (`DEIN-GITHUB-NAME` steht noch in `package.json`). |
| „Kein Release gefunden“ | Repository ist privat, es gibt noch kein veröffentlichtes Release, oder es ist nur ein Entwurf. |
| `release.bat`: „Push fehlgeschlagen“ | Schritt 3 nicht gemacht oder nicht angemeldet; im Terminal `git push` ausprobieren und die Meldung lesen. |
| `release.bat`: Tag gibt es schon | Höhere Versionsnummer nehmen. Einen falschen Tag löschst du mit `git tag -d v4.10.0` und `git push origin :refs/tags/v4.10.0` (und das Release auf GitHub). |
| Actions rot bei „tests“ | Ein Test schlägt fehl; im Log ansehen. Es wird dann nichts gebaut. |
| Actions rot bei „build“ | Log öffnen. Häufig Rechte (Schritt 4) oder ein Tippfehler in `package.json`. |
| Nutzer sieht trotz neuer Version nichts | Version im Programm ist schon gleich/höher, oder GitHub war kurz nicht erreichbar → „Jetzt nach Updates suchen“. |
| Linux: AppImage startet nicht | `libfuse2` installieren (`sudo apt install libfuse2`) oder über `ps2-squad-tracker` starten (der Wrapper nutzt dann den Entpack-Modus). |

---

## Ehrlich: was ich getestet habe und was nicht
**Getestet (hier im Sandkasten):**
- Die Update-Logik mit Testfällen (Versionsvergleich, alle Zustände, Installer-Ablauf mit einem nachgebauten electron-updater, Fehlerfälle) und die Oberfläche in einem echten Electron-Fenster gegen einen Schein-GitHub-Server.
- Das Linux-Paket (AppImage, tar.gz) wird gebaut und enthält die Update-Infos (`latest-linux.yml`).
- `install-linux.sh` (Installieren/Entfernen) und `release.sh` (Version setzen, Commit, Tag, Push) in Wegwerf-Ordnern.

**Nicht getestet:**
- Der **Windows-Installer** konnte hier nicht gebaut werden (der NSIS-Schritt braucht Windows oder Wine). Das übernimmt GitHub auf einem Windows-Rechner; ob dein erster Lauf direkt grün wird, weiß ich nicht.
- Die **GitHub-Actions-Datei** und das **echte Update über GitHub** (Download, Neustart, Einspielen) habe ich nicht gegen ein echtes Repository gesehen.
- `release.bat` ist wie `release.sh` gebaut, lief aber nicht unter Windows.
