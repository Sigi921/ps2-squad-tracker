# PS2 Squad Tracker v4.10.3 (Census-API, Screenshot-Import, Soundboard, Session-Statistik)

**Start:** `start.bat` doppelklicken (Node.js nötig). Beim ersten Start bzw. nach dem Update werden die Pakete
(Electron, ws, tesseract.js + Sprachdaten, ca. 100 MB) installiert. Danach läuft alles offline außer der Census-API.

## Ablauf
1. Rechts deinen **Charakternamen** eintragen → "Outfit laden". Dein Outfit wird per API gefunden, alle Mitglieder erscheinen links.
2. **Spieler anklicken**, die getrackt werden sollen (oder "Alle Online wählen"). Auswahl bleibt gespeichert.
3. Rechts die **Klassen** wählen, die einen Toast auslösen, sowie Monitor und Ecke.
4. Die Liste aktualisiert sich **alle 5 Minuten** automatisch, oder sofort über "Jetzt aktualisieren".
5. Zusatz-Outfits und Einzelspieler („Weitere Spieler / Outfits“) verschwinden per ✕ **sofort** aus Liste und Tracking, ohne Neuladen.
   Die Outfit-Zuordnung (Name → Outfit, Tag → Outfit) wird eine Stunde gemerkt, ein Abruf kostet dadurch nur 1 Anfrage pro Outfit.

## Service-ID (Census-Schlüssel)
Das Tool läuft ohne Anmeldung mit der öffentlichen ID **s:example** (10 Abfragen pro Minute und IP). Es bremst sich selbst auf 8 pro Minute,
damit nichts abgelehnt wird. Für normales Tracken reicht das: Tode und Revives kommen über die Live-Verbindung (EventStream), nicht über
Abfragen. Wer oft Screenshots importiert, trägt unter „Erweitert → Service-ID“ eine eigene, kostenlose ID ein
(census.daybreakgames.com → „Service ID“ anfordern); dann entfällt die Bremse.

## Screenshot-Import (ab 4.1)
1. Im Spiel die **Platoon-Seite** (Social → Platoon) oder die **Squad-Ansicht** (Liste mit CLASS/OUTFIT/NAME/BR/LOCATION) öffnen,
   Screenshot machen (Windows+Shift+S). Ein Zuschnitt nur der Liste reicht.
2. Im Tool **Strg+V** drücken (oder „📷 Screenshot“ → „Aus Zwischenablage einfügen“). Das war's: Die Namensspalten werden **automatisch gefunden**
   (Platoon: große Liste + die kleinen Squads rechts, leere werden übersprungen; Squad-Ansicht: die breite Liste) und gelesen.
   Falsches Bild? „🗑 Bild entfernen“ oder „📋 Neues Bild einfügen“ (ersetzt das Bild samt seiner Ergebnisse).
3. Ergebnisliste: ✔ sicher (steht eindeutig in einer Outfit-Liste) / ❓ bitte prüfen / ✖ nicht erkannt.
   Bei ❓ und ✖ öffnet sich ein **Rückfrage-Fenster** mit Bildausschnitt der Zeile, Vorschlägen (mit Outfit-Tag) und
   Eingabefeld (Name tippen, z. B. `co69la3` oder `[DIGT] co69la3`).
4. „Übernehmen“ trackt die ausgewählten Spieler. Neue Outfit-Tags (z. B. [DIGT]) können gleich zur Liste hinzugefügt werden.

Die Erkennung orientiert sich an festen Elementen der Seite (Spaltenköpfe OUTFIT/LOCATION, die Squad-Namen BRAVO/CHARLIE/DELTA,
bei der Squad-Ansicht zusätzlich die [TAG]-Zeilen) und skaliert mit der Auflösung. Klappt das bei einem Screenshot nicht, schaltet das Tool selbst auf
„✎ Bereich selbst markieren“ um (Rahmen um die Namen ziehen). Das geht auch jederzeit per Button.

**Abfragen sparen:** Das Lesen der Namen passiert komplett lokal (ohne Internet). Census wird nur für Spieler gebraucht, die nicht in einer
geladenen Outfit-Liste stehen (nur so kommt man an die Spieler-ID, die fürs Tracken nötig ist). Alle offenen Namen gehen dabei in
**einer** gesammelten Abfrage raus; nur was danach noch unklar ist, bekommt wenige Suchanfragen (höchstens 6 pro Minute).

Sicher übernommen wird, was eindeutig in einer geladenen Outfit-Liste steht, oder ein Census-Name, der mehrfach exakt gelesen wurde
und dessen Outfit-Tag stimmt. Alles andere wird im Rückfrage-Fenster bestätigt.

## Sounds (ab 4.3)
Knopf **🔊 Sounds** oben rechts. Ein Sound startet in dem Moment, in dem der Toast erscheint – so hörst du, wer gefallen ist, ohne zu lesen.
- **Spieler**: jedem verfolgten Spieler einen eigenen Sound geben (oder „Kein Sound“). ▶ spielt vor, „Toast + Sound“ löst einen Testtoast mit seinem Sound aus. „Fehlende automatisch verteilen“ gibt allen ohne Sound unterschiedliche Sounds.
- **Sounds & Einstellungen**: 16 eingebaute Sounds (werden direkt erzeugt, keine Dateien) plus eigene. Pro Sound: Lautstärke (bis 200 %), **Länge** (maximale Abspieldauer pro Durchgang, 0 = ganz; längere Sounds werden weich ausgeblendet, kürzere nicht gestreckt), **Wiederholungen** (1–20) und **Pause** dazwischen.
- **Eigene Sounds**: „+ Eigene Sounds hinzufügen“ oder Dateien ins Fenster ziehen (mp3, wav, ogg, m4a, flac; max. 15 MB, bis 40 Stück). Sie werden in den Programmordner kopiert (`sounds/` neben der config.json); nicht abspielbare Dateien werden gleich wieder entfernt.
- **Allgemein**: Sounds an/aus, Gesamtlautstärke, Standard-Sound für alle ohne eigenen, bei „lebt wieder“ abbrechen, max. gleichzeitige Sounds (die ältesten enden zuerst), Sounds auch in OBS.
Die Sounds werden vom Overlay abgespielt (Systemton des Overlay-Fensters, kein Klick nötig). Stirbt ein Spieler erneut, startet sein Sound neu; beim Neuladen des Overlays werden alte Toasts **nicht** erneut vertont. In der OBS-Browserquelle sind die Sounds standardmäßig aus (sonst hört der Stream mit).

## Session-Statistik (ab 4.4, eigenes Fenster ab 4.6)
Knopf **📊 Session** (neben Sounds) öffnet die Statistik in einem **eigenen Fenster**. Das lässt sich frei verschieben und in der Größe ändern (Position wird gemerkt), das Tracking-Fenster kann offen bleiben oder minimiert werden. Der Knopf 📌 hält das Statistik-Fenster immer im Vordergrund. Beim Öffnen startet immer **Einzeln**.

**Wer wird gezählt?** Alle Spieler aus deiner Liste, die **online** sind – auch die, die du nicht angeklickt hast –, dazu du selbst. Wer sich später einloggt, kommt automatisch dazu (Login-Events). Wer einmal dabei war, bleibt bis zum Reset in der Tabelle (ausgegraut, solange er offline ist). **Toasts und Sounds gibt es weiterhin nur für angeklickte Spieler.**

**Spielzeit:** Sie startet beim **Login-Event** des Charakters. War er beim Start des Tools (oder beim Reset) schon online, startet sie ab diesem Zeitpunkt („seit Tool-Start“). Die frühere Korrektur über Census (`last_login`) ist entfernt, sie lieferte teils Tage. Mehrere Logins in einer Session zählen zusammen.

**Kennzahlen** (Team und Einzeln, Tooltips an den Spaltenköpfen bzw. Karten):
- **K/D** = Kills ÷ Tode.
- **Echte K/D** = Kills ÷ (Tode − Belebt). Tode, nach denen man wiederbelebt wurde, zählen nicht als echter Verlust. Ist der Nenner 0 oder kleiner, wird einfach die Zahl der Kills angezeigt.
- **K+R/D** = (Kills + selbst durchgeführte Revives) ÷ Tode (ohne Tode: Kills + Revives).
- Außerdem: Zeit, K, D, HS %, K/min, Killserie, Heals, Revives (gegeben/erhalten), C4-Kills, XP, XP/h, Tode nach Klasse, Top-Waffen. Spaltenköpfe sortieren; dein eigener Name (du) führt zur Einzelstatistik.

**Einzeln** – immer **dein eigener Charakter** (der Name aus „Dein Charakter“). Links alle Zahlen gebündelt (Karten, XP-Quellen, Waffen; C4 erkannt am Waffennamen), rechts daneben das **Kill- & Todes-Log** (letzte 150 Ereignisse, neueste zuerst; Filter Alle/Kills/Tode): Zeit, Ereignis, Gegner mit Outfit-Tag, Klasse, Waffe, Headshot und das **lebenslange K/D des Gegners** (ab 2,5 rot). Ganz unten über die volle Breite: „Meist getötet von“ / „Meist getötet“ mit dem Ø-K/D eurer Killer und Opfer. Namen, Tags, Gegner-K/D und Waffen-/XP-Namen werden im Hintergrund in Sammelabfragen nachgeladen und in `sessions.json` gemerkt; bis dahin steht „…“.

Sonstiges:
- **Diagnose** unten im Statistik-Fenster: Verbindungsstatus zum Census-Stream, Unterbrechungen (verpasste Events kommen nicht nach, dort fehlen Zahlen) und XP-Ereignisse. Wer einmal in der Statistik war, bleibt auch dann abonniert, wenn die Liste kurz hängt.
- **Reset** setzt alles auf null (zwei Klicks zur Sicherheit). Wer gerade online ist, zählt ab diesem Moment neu. Einen Verlauf gibt es nicht mehr. Beim Neustart des Programms läuft die Session innerhalb von 2 Stunden weiter. „Kopieren“ erzeugt eine Textzusammenfassung (Team bzw. dein Charakter mit den letzten 15 Log-Einträgen), z. B. für Discord.
- Teamkills zählen nicht als Kill (Spalte „TK“), Selbstmorde/Umwelt zählen als Tod. K/min und XP/h erscheinen erst nach einer Minute Spielzeit.
- Technik: Für gezählte Spieler abonniert das Tool Tod/XP/Login-Events, für den Rest der Liste nur Login/Logout (damit Neuzugänge auffallen). Kills, Heals und Revives kommen aus denselben Census-Events wie die Toasts. Heals zählen die Heal-XP (IDs 4 und 51), Revives die Revive-XP (7 und 53). Liefert Census für einen Spieler keine Kill-Events, bleibt K bei 0 – dann erscheint ein Hinweis.
Gespeichert wird in `sessions.json` neben der config.json.

## Squad-Radar über der Minimap (ab 4.8, ab 4.9.2 nur noch Pfeile neben der Squad-Liste; noch nicht im echten Spiel getestet)
Knopf **🎯 Squad-Radar**. Census liefert keine Positionen, deshalb liest dieses Feature den **Bildschirm** (wie OBS; am Spiel selbst wird nichts verändert). Es ersetzt die Namensschilder-Pfeile aus 4.7, die es nicht mehr gibt.
- **Karte:** Jeder Squad-Spieler hat auf der Minimap eine grüne Blase mit seiner **Nummer**. Das Tool schneidet die Karte aus dem Bild (fester Bereich unten links), findet die Blasen an ihrer Farbe (der hellere Wegpunkt-Stern zählt nicht) und liest die Ziffern per **Mustervergleich** (5×7 Pixel; OCR ist dafür zu unsicher). Die Minimap ist **statisch nach Norden ausgerichtet** (dreht sich nicht mit). Den Pfeil rechnet das Tool deshalb aus *Winkel der Blase zur Kartenmitte minus deine Blickrichtung* (siehe „Blickrichtung“). Dreht sich deine Karte im Spiel doch mit, unter 🎯 Squad-Radar „Karte dreht sich mit mir“ ankreuzen.
- **Namen:** Die **Squad-Liste** unten links (Nummer, Name) wird alle 2,5 s per OCR gelesen und gegen deine Outfit-Liste abgeglichen (OCR-Fehler wie i/l/1 werden korrigiert). So wird aus „Nr. 2“ der Name. Wer nicht in deiner Liste steht, erscheint mit dem gelesenen Namen. Du selbst wirst nicht angezeigt (über deinen Charakternamen, oder feste Nummer einstellen).
- **Panel (neu in 4.9.2):** Das große Namens-Panel ist weg. Es gibt nur noch **Pfeil + Entfernung** direkt **rechts neben der Squad-Liste** (jede Zeile auf Höhe des Spielernamens, den das Spiel dort zeigt). Die Namenserkennung läuft unsichtbar weiter, damit Nummer → Zeile → Pfeil stimmt. Pfeil nach oben = gerade aus, rechts = rechts von dir, unten = hinter dir. Cyan = gerade gelesen, Umriss = Ziffer verdeckt, aber dem zuletzt dort gesehenen Spieler zugeordnet, orange/blass = zuletzt gesehen, grau = Blickrichtung unbekannt (dann Pfeil = Himmelsrichtung auf der Karte), „–“ = nicht auf der Karte. Rechts oben im Panel steht klein „Blick W 263°“ bzw. „Blick ?“.
- **Blickrichtung (neu in 4.9.2):** Das Tool liest sie aus der **Kompassleiste über der Minimap** (Buchstaben N/NO/O … wandern beim Drehen seitwärts). Automatisch eingerastet wird bisher nur am breiten **W**; sonst folgt es der Drehung ab dem letzten bekannten Wert. Fehlt die Richtung („Blick ?“): 🎯 Squad-Radar → **Blickrichtung**, Richtung wählen, in die du gerade schaust, und „Ich schaue gerade dorthin“ klicken. Danach läuft es alleine weiter.
- **Farben aus der Liste (neu in 4.9.2):** Die Blasenfarbe wird aus der Schriftfarbe der Spielernamen in der Squad-Liste gelesen. Bei grün bleibt alles wie bisher; sind die Blasen gelb, blau o. ä., sucht die Kartenerkennung automatisch diese Farbe. Wechselst du das Squad, passt sich das an (nach spätestens ein paar Listen-Durchläufen).
- **Fix 4.9.3 (nach echtem Screenshot):** (1) Die Blasen hatten dort einen etwas anderen Grünton (#39b54a statt #32c800) und wurden gar nicht gefunden – jetzt werden verschiedene Grüntöne erkannt (der hellere Wegpunkt-Stern bleibt ausgenommen), die Ziffern 3, 4, 7 sind an echten Pixeln nachgemessen. (2) Die OCR verschluckte die Nummern links neben den Namen; sie werden jetzt zusätzlich mit dem eigenen Ziffernleser aus dem Farbbild gelesen. (3) Die Kompassleiste wird auch bei hellem Hintergrund richtig gelesen, und das **N** rastet die Blickrichtung automatisch ein (neben dem W). (4) Ein gelb markierter eigener Eintrag in der Liste zählt nicht als Blasenfarbe.
- **Neu in 4.9.4 – Pfeilring ums Fadenkreuz (🧭 Pfeile):** Rund um die Bildschirmmitte (360°, Abstand einstellbar) zeigt für jeden Squad-Spieler ein Pfeil, wo er steht: oben = vor dir, rechts = rechts von dir, unten = hinter dir. Dazu Nummer, optional Name und Entfernung. Einstellbar: wer verfolgt wird (alle oder nur angekreuzte Nummern 1–12), „nur Pfeil“ / „Pfeil + Nummer“ / „Pfeil + Nummer + Name“, Entfernung an/aus, zuletzt gesehene Position blass anzeigen, Farbe (je Spieler oder eine), Abstand, Größe, Deckkraft und Versatz (folgt auf Wunsch dem Versatz deines Crosshairs). Der Ring ist ein durchklickbares Fenster über dem Spiel (Fenster-/randloser Modus) und braucht die laufende Minimap-Erkennung und eine bekannte Blickrichtung (sonst zeigt er „Blick ?“). Spieler direkt neben dir erscheinen als Kreis unter dem Fadenkreuz.
- **Neu in 4.9.4 – Liste folgt dem Squad:** Die Squad-Liste wird jetzt zeilenweise über die Nummernspalte gelesen. Dadurch folgt das Panel der Liste, wenn Spieler beitreten oder gehen (Liste wächst/schrumpft/verschiebt sich): Der Ausschnitt ist höher (Standard `y 62 %, Höhe 36,5 %`, reicht für 12 Spieler), neue Zeilen erscheinen nach ≈ 1,5 s, wer 3 Durchläufe fehlt, wird entfernt. Unveränderte Zeilen kosten fast nichts (Zwischenspeicher); alle ≈ 10 s gibt es zur Gegenprobe zusätzlich die Lesung der ganzen Liste. Das Schloss sitzt knapp über der ersten Zeile.
- **Neu in 4.9.4 – Gruppenführer:** Der Führer hat auf der Karte einen goldenen Stern statt einer Ziffernblase und in der Liste einen goldenen Stern vor dem Namen. Beides wird jetzt erkannt und zugeordnet (nur wenn genau ein Eintrag den Stern trägt; mehrere goldene Sterne auf der Karte, z. B. ein Wegpunkt, können ihn verwechseln – dann wird der dem letzten Platz nächste genommen).
- **Neu in 4.9.4 – Echtzeit:** Karte ≈ 15×/s (vorher 4×), Kompassleiste 20×/s, Panel- und Ringaktualisierung 20×/s, Videoaufnahme bis 30 Bilder/s. Die Namensliste (Beitritte/Abgänge) braucht ≈ 1,5 s.
- **Lage der Pfeile:** Die Zeilenhöhe kommt aus der OCR-Position der Namen. Das Panel sitzt 6 px rechts neben der Liste (128 px breit); verschieben geht weiter über das Schloss.
- **Drehen (ab 4.8.1):** Verschwindet ein Spieler von der Karte, bleibt sein Pfeil nicht stehen, sondern **dreht sich gegen deine Kameradrehung mit**. Die Drehung liest das Tool aus der **Kompassleiste direkt über der Karte** (sie wandert beim Drehen seitwärts; 10× pro Sekunde, unabhängig von Position und Gedränge, an deinen Bildern auf ca. 1° genau). Bewegst du dich selbst, wird die letzte Richtung ungenauer, weil das Tool deine Laufbewegung nicht kennt.
- **Screenshots und Verschieben (ab 4.8.2/4.8.3):** Das Panel ist jetzt **auch in Screenshots und Aufnahmen sichtbar** (Win+Shift+S, OBS …). Damit die Erkennung das Panel nicht selbst als Karte oder Liste liest, blendet sie dessen Bereich im Bild vorher schwarz aus. Wer das Panel lieber unsichtbar für Aufnahmen will, schaltet in 🎯 Squad-Radar „in Screenshots sichtbar“ ab. **Verschieben (ab 4.8.3, ohne Tastenkürzel):** Links oben im Panel sitzt ein kleines **Schloss**. 🔒 zu = das Panel ist durchklickbar und bleibt bei Fehlklicks stehen (nur das Schloss selbst reagiert auf die Maus). Schloss klicken → 🔓 offen, das Panel bekommt einen orangen Rahmen und lässt sich mit gedrückter linker Maustaste an eine beliebige Stelle ziehen. Danach das Schloss wieder zuklicken. Die Position wird gespeichert, 🎯 Squad-Radar → „Standardplatz“ setzt sie zurück; dort gibt es auch einen Entsperren-Knopf und als Reserve das Kürzel Strg+Alt+M. Das Panel sitzt jetzt 24 px über der Karte, damit es die Kompassleiste nicht verdeckt.
- **Meter eichen (ab 4.8.1):** Wie viele Meter die Karte zeigt, hängt von deinem Zoom ab und lässt sich nicht aus dem Bild lesen. Deshalb unter 🎯 Squad-Radar → **Eichen**: Stell dich zu einem Squad-Spieler, schätze die echte Entfernung (z. B. 10 m), trag sie ein und klick „Auf nächsten Squad-Spieler eichen“. Das Tool rechnet daraus die Kartenbreite aus und speichert sie. **Nach jedem Zoomwechsel neu eichen.** Die Richtung stimmt unabhängig davon. Der Startwert (300 m) ist nur geraten.
- **Grenzen (ehrlich):** Die Blasen bleiben beim Zoomen gleich groß, bei Gedränge überdecken sich Blasen oder Ziffern (dann „unklar“ bzw. zugeordnet über den letzten Platz). Die Ziffern 2 und 5 sind an echten Screenshots geprüft, 0, 1, 3, 4, 6–9 nur mit gezeichneten Mustern; die 4 war im Beispielbild teils überdeckt. **Nicht geprüft:** echte gelbe/blaue Blasen im Spiel, die Buchstaben N/O/S der Kompassleiste (nur W), andere Auflösungen als 1080p, Ultrawide. Bereiche (Minimap, Squad-Liste, Kompassleiste) sind für 16:9 bei 1080p eingemessen und als Anteile gespeichert; bei anderer HUD-Größe unter „Bereiche“ anpassen. Das Panel nimmt an, dass das Spiel den gewählten Monitor füllt (sonst Panel verschieben).
- **Einrichten:** Spiel im **Fenster- oder randlosen Modus** starten (exklusives Vollbild lässt sich nicht aufnehmen), 🎯 Squad-Radar öffnen, „Erkennung aktiv“. Quelle ist automatisch das Fenster „PlanetSide 2“. Mit **Live-Vorschau** siehst du den ausgeschnittenen Kartenbereich mit den gefundenen Nummern (grün) und unklaren Blasen (orange) und die gelesene Squad-Liste, mit **📸 Testbild speichern** landen Bild + Ergebnis als Dateien im Ordner `vision-debug` neben der config.json (zum Schicken, falls die Erkennung nicht trifft).
- Die Erkennung kostet wenig CPU (Karte ca. 4× pro Sekunde, wenige Millisekunden; die Listen-OCR ca. alle 2,5 s). Ob das Spiel bzw. dessen Anti-Cheat Bildschirmaufnahme durch Zusatzprogramme toleriert, kann das Tool nicht garantieren. Es wird nur der Bildschirm gelesen.

## Crosshair (ab 4.9.0, neu und noch nicht im echten Spiel getestet)
Knopf **➕ Crosshair**. Zeigt ein eigenes Fadenkreuz **genau in der Bildschirmmitte** (ein durchklickbares, transparentes Fenster über dem Spiel).
- **12 Formen:** Punkt, Ring, Ring + Punkt, Kreuz, Kreuz + Punkt, Ring + Kreuz, T-Kreuz, Diagonalkreuz, Winkel, Ecken, Raute, Dreieck.
- **Einstellbar:** Farbe (Farbwähler + Schnellfarben), Größe, Strichstärke, Lücke in der Mitte (bei Kreuz/T/Diagonalkreuz), Deckkraft, schwarzer Rand (macht es auf hellem Hintergrund sichtbar), Versatz in Pixeln mit „Zentrieren“. Die Vorschau zeigt alles live; die Einstellungen werden gespeichert und beim Start wieder angewandt.
- **Mitte:** Bezugspunkt ist die Mitte des gewählten Anzeige-Monitors (Einstellung „Monitor“ unter „Toast-Anzeige“, Standard Hauptbildschirm). Bei ungerader Strichstärke sitzt die Linie ein halbes Pixel versetzt, damit sie scharf bleibt statt zu verwaschen.
- **Grenzen:** Spielt PlanetSide 2 im Fenstermodus, der nicht den ganzen Monitor füllt, ist die Bildschirmmitte nicht die Spielmitte (dann Versatz nutzen). Das Crosshair des Spiels wird nicht entfernt, sondern nur überdeckt. Exklusives Vollbild zeigt keine Overlays. Ob der Anti-Cheat Overlay-Fenster toleriert, kann das Tool nicht garantieren.

## Als EXE verpacken (Windows)
**`build-exe.bat`** doppelklicken. Das Skript installiert beim ersten Lauf die Abhängigkeiten und baut mit electron-builder zwei Dateien in `dist`:
- `PS2-Squad-Tracker-Setup-<Version>.exe` – **Installer**, installiert nur für den eigenen Benutzer (**keine Admin-Rechte**), legt Startmenü-/Desktop-Verknüpfung an. Diese Variante kann sich **im Programm selbst aktualisieren**.
- `PS2-Squad-Tracker-<Version>-portable.exe` – läuft ohne Installation. Neue Versionen werden erkannt, der Download öffnet sich im Browser, die alte Datei wird einfach ersetzt (Einstellungen bleiben).

Das Bauen braucht nur Node.js und Internet beim ersten Lauf. Einstellungen, Sounds und Sitzungen liegen unter `%APPDATA%\ps2-squad-tracker` und bleiben bei Updates erhalten. Die EXE ist nicht signiert; beim ersten Start kann Windows SmartScreen warnen („Weitere Informationen → Trotzdem ausführen“).

**4.10.3:** Das Programm braucht zum Laufen kein `pngjs` mehr (die kleinen Zeilenbilder für die OCR schreibt jetzt `lib/pngenc.js` mit Node-Bordmitteln; `pngjs` bleibt nur für die Tests). Damit kann der Startfehler „Cannot find module 'pngjs'“ nicht mehr auftreten, egal wie die EXE verpackt wurde. Geprüft mit einer Verpackung, in der `pngjs` absichtlich fehlte.

**4.10.2:** `start.bat`, `build-exe.bat`, `start-linux.sh` und `build-linux.sh` prüfen jetzt jedes Mal, ob alle Pakete aus `package.json` in `node_modules` liegen, und installieren sonst nach. Vorher reichte ein einzelner Ordner als Merkmal, deshalb konnte ein altes `node_modules` ein neues Paket (pngjs) verschweigen und die gebaute EXE startete nicht. `build-exe.bat` prüft nach dem Bauen zusätzlich, dass alle Pakete in der fertigen App stecken, und bricht sonst mit einer Meldung ab.

**4.10.1:** Behebt den Startfehler „Cannot find module 'pngjs'“ in der EXE (das Paket lag nur bei den Entwickler-Paketen und wurde nicht mit eingepackt). Ein neuer Test prüft ab jetzt, dass alle geladenen Pakete mitgepackt werden.

## Updates über GitHub (neu in 4.10.0)
Oben in der Kopfzeile zeigt der Knopf die **Versionsnummer**; gibt es eine neuere Version, steht dort „⬆ Update x.y.z“. Das Fenster dahinter prüft, lädt und startet neu. Das Programm sucht beim Start und danach alle 6 Stunden (abschaltbar) in den **GitHub-Releases** nach einer neueren Version.
- **Windows-Setup und Linux-AppImage:** Update wird im Programm geladen und nach „Neu starten“ eingespielt (electron-updater).
- **Portable EXE und tar.gz:** Das Programm erkennt die neue Version, der Download öffnet sich im Browser.
- **Einrichten und Veröffentlichen:** siehe **`ANLEITUNG-GITHUB.md`** (Repository anlegen, Namen eintragen, `release.bat` bzw. `release.sh` für neue Versionen; GitHub baut Windows- und Linux-Dateien selbst über `.github/workflows/release.yml`).
- Solange in `package.json` noch `DEIN-GITHUB-NAME` steht, meldet das Programm „Update-Quelle noch nicht eingerichtet“.

## Linux (ab 4.9.1)
Das Tool läuft unter Linux (getestet mit Electron unter X11: Bildschirmaufnahme, Squad-Liste per OCR, Panel, Crosshair, Schloss und Ziehen mit echten Mausklicks).
- **Starten aus dem Quellcode:** `./start-linux.sh` (installiert beim ersten Mal die Abhängigkeiten, startet mit `--no-sandbox`, weil Chromiums SUID-Sandbox bei npm-installiertem Electron meist nicht eingerichtet ist).
- **Installieren (empfohlen):** `./install-linux.sh` kopiert das AppImage nach `~/.local/share/ps2-squad-tracker`, legt `ps2-squad-tracker` in `~/.local/bin` und einen Startmenü-Eintrag an (ohne root). Ohne Datei im Ordner lädt es das neueste GitHub-Release (`--repo NAME/ps2-squad-tracker`). Danach aktualisiert sich das Programm selbst. Entfernen: `./install-linux.sh --uninstall`. Das AppImage braucht `libfuse2`; fehlt es, startet der Wrapper im Entpack-Modus.
- **Paket bauen:** `./build-linux.sh` erzeugt im Ordner `dist` ein **AppImage** und ein **tar.gz**. AppImage: `chmod +x PS2-Squad-Tracker-*.AppImage && ./PS2-Squad-Tracker-*.AppImage` (bei einem Sandbox-Fehler mit `--no-sandbox` starten).
- **Fenstermanager:** Panel und Crosshair sind durchsichtige Fenster und brauchen einen **Compositing-Fenstermanager** (GNOME, KDE, Cinnamon, XFCE mit aktivem Compositing …). Ohne Compositing sind sie schwarze Kästen. Hilft das nicht, mit `--disable-gpu` starten.
- **X11 statt Wayland:** Fenster über dem Spiel (immer im Vordergrund, genaue Position) und die Bildschirmaufnahme funktionieren zuverlässig unter einer **X11-Sitzung**. Unter reinem Wayland können Compositor und Aufnahme-Freigabe (Portal) das einschränken; das konnte ich nicht testen.
- **Unterschiede zu Windows:** Das Schloss zum Verschieben sitzt in einem eigenen kleinen Fenster (Linux kann durchklickbare Fenster nicht gleichzeitig Mausbewegungen melden). „In Screenshots sichtbar“ gibt es nur unter Windows/macOS; unter Linux ist das Panel immer sichtbar, die Erkennung blendet seinen Bereich aus. Das Tastenkürzel Strg+Alt+M kann von deinem Desktop belegt sein.
- **PlanetSide 2 selbst** läuft unter Linux über Steam/Proton. Für die Aufnahme am besten **randloses Fenster** nutzen. Ob das Zusammenspiel mit dem Spiel und dem Anti-Cheat klappt, kann ich nicht beurteilen.

## Grenzen
- Die Census-API hat **keine Squad-/Platoon-Daten**. Deshalb: Outfit-Liste + Anklicken bzw. Screenshot.
- Tode kommen mit ca. 1–5 s Verzögerung (Server-seitig).
- Toast verschwindet bei Revive (XP 7/53), neuer Aktivität des Spielers, Login/Logout, spätestens nach der Fallback-Zeit (Standard 20 s – länger kann niemand wiederbelebt werden).
- Der Online-Status von Census ist manchmal verzögert. Ist jemand fälschlich "offline", "nur Online" ausschalten.
- Optional: OBS-Browserquelle `http://localhost:3333` (unter "Erweitert").

## Tests
`npm install` und `npm test` (Zustandsmaschine, Census-Parser und Abfrage-Bremse, EventStream, Namensabgleich, Layout-Erkennung,
OCR gegen die Screenshots in test/fixtures: Platoon-Seite zweimal, Squad-Ansicht, Sound-Konfiguration, Sound-Engine, OBS-Sound-Route, Session-Statistik, Minimap-Erkennung an drei echten Minimap-Ausschnitten, Squad-Radar, Crosshair-Formen).
