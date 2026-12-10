#!/usr/bin/env bash
# PS2 Squad Tracker unter Linux installieren (ohne root, nur fuer deinen Benutzer).
#   ./install-linux.sh                 nimmt ein AppImage aus dem Ordner (oder dist/), sonst laedt es das neueste Release
#   ./install-linux.sh --file X.AppImage
#   ./install-linux.sh --repo NAME/ps2-squad-tracker   (GitHub-Repo fuer den Download)
#   ./install-linux.sh --uninstall     entfernt Programm und Startmenue-Eintrag (Einstellungen bleiben)
# Updates danach: direkt im Programm (Knopf oben rechts mit der Versionsnummer).
set -e
REPO="${PS2_REPO:-Sigi921/ps2-squad-tracker}"
HERE="$(cd "$(dirname "$0")" && pwd)"
DIR="$HOME/.local/share/ps2-squad-tracker"
APP="$DIR/PS2-Squad-Tracker.AppImage"     # fester Name: das Update im Programm ersetzt genau diese Datei
BIN="$HOME/.local/bin/ps2-squad-tracker"
DESK="$HOME/.local/share/applications/ps2-squad-tracker.desktop"
FILE=""

while [ $# -gt 0 ]; do
  case "$1" in
    --uninstall) rm -f "$APP" "$BIN" "$DESK"; rmdir "$DIR" 2>/dev/null || true
      echo "Entfernt. Einstellungen liegen weiter unter ~/.config/ps2-squad-tracker (bei Bedarf selbst loeschen)."; exit 0 ;;
    --file) FILE="$2"; shift 2 ;;
    --repo) REPO="$2"; shift 2 ;;
    *) echo "Unbekannte Option: $1"; exit 1 ;;
  esac
done

if [ -z "$FILE" ]; then
  FILE="$(ls -1t "$HERE"/*.AppImage "$HERE"/dist/*.AppImage 2>/dev/null | head -n1 || true)"
fi
if [ -z "$FILE" ]; then
  case "$REPO" in DEIN-GITHUB-NAME*) echo "Kein AppImage gefunden und --repo nicht gesetzt. Entweder --file angeben oder das Repo eintragen."; exit 1 ;; esac
  command -v curl >/dev/null || { echo "curl fehlt (z. B. 'sudo apt install curl')."; exit 1; }
  echo "Suche neuestes Release von $REPO ..."
  URL="$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest" | grep -o '"browser_download_url": *"[^"]*\.AppImage"' | head -n1 | sed 's/.*"\(https[^"]*\)"/\1/')"
  [ -n "$URL" ] || { echo "Kein AppImage im neuesten Release gefunden (Repo oeffentlich? Release veroeffentlicht?)."; exit 1; }
  FILE="$(mktemp --suffix=.AppImage)"; trap 'rm -f "$FILE"' EXIT
  echo "Lade $URL"; curl -fL --progress-bar -o "$FILE" "$URL"
fi
[ -f "$FILE" ] || { echo "Datei nicht gefunden: $FILE"; exit 1; }

mkdir -p "$DIR" "$HOME/.local/bin" "$HOME/.local/share/applications"
cp -f "$FILE" "$APP"; chmod +x "$APP"

cat > "$BIN" <<WRAP
#!/usr/bin/env bash
# Startet PS2 Squad Tracker. Ohne libfuse2 laeuft das AppImage im Entpack-Modus.
if ! ldconfig -p 2>/dev/null | grep -q 'libfuse.so.2'; then export APPIMAGE_EXTRACT_AND_RUN=1; fi
# --no-sandbox: Chromium-Sandbox braucht bei AppImages oft Root-Rechte, die hier nicht vorhanden sind
exec "$APP" --no-sandbox "\$@"
WRAP
chmod +x "$BIN"

cat > "$DESK" <<DESKTOP
[Desktop Entry]
Type=Application
Name=PS2 Squad Tracker
Comment=PlanetSide 2 Squad Tracker
Exec=$BIN
Terminal=false
Categories=Game;
DESKTOP
command -v update-desktop-database >/dev/null && update-desktop-database "$HOME/.local/share/applications" 2>/dev/null || true

echo "Installiert nach $DIR"
echo "Starten: im Startmenue 'PS2 Squad Tracker' oder im Terminal: ps2-squad-tracker"
case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) echo "Hinweis: ~/.local/bin ist nicht im PATH - das Terminal-Kommando geht erst nach neuem Login, das Startmenue sofort." ;; esac
