#!/data/data/com.termux/files/usr/bin/bash
# YT Legacy server: installer for Termux (Android 7 or newer, Termux from F-Droid or GitHub).
#
# Either run it from the unzipped ytlegacy-server folder:
#     bash termux-install.sh
# or straight from GitHub:
#     curl -fsSL https://raw.githubusercontent.com/eloredo413-hue/sand/claude/laughing-babbage-gjtdqb/ytlegacy/server/termux-install.sh | bash
#
# It installs Python, Node.js (yt-dlp needs a JavaScript runtime for YouTube), ffmpeg and yt-dlp,
# copies the server to ~/ytlegacy, and adds a `ytlegacy` command plus a Termux:Widget shortcut.
set -e

REPO_RAW="https://raw.githubusercontent.com/eloredo413-hue/sand/claude/laughing-babbage-gjtdqb/ytlegacy/server"
FILES="server.py gdata.py backend.py mock_backend.py config.example.json start-termux.sh"
DEST="$HOME/ytlegacy"

if [ -z "$PREFIX" ] || [ "${PREFIX#*com.termux}" = "$PREFIX" ]; then
    echo "This installer is for Termux on Android. On a PC, use start-server.sh or start-server.bat." >&2
    exit 1
fi

say() { printf '\n\033[1;34m==> %s\033[0m\n' "$1"; }

say "Installing packages (Python, Node.js, ffmpeg). This can take a few minutes."
pkg update -y -o Dpkg::Options::=--force-confnew
pkg install -y python nodejs ffmpeg curl

say "Installing yt-dlp"
python -m pip install -U --disable-pip-version-check yt-dlp yt-dlp-ejs

say "Copying the server to $DEST"
mkdir -p "$DEST"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd || true)"
if [ -n "$SRC" ] && [ -f "$SRC/server.py" ] && [ "$SRC" != "$DEST" ]; then
    for f in $FILES; do cp "$SRC/$f" "$DEST/"; done
elif [ ! -f "$DEST/server.py" ] || [ "$1" = "--update" ]; then
    for f in $FILES; do curl -fsSL "$REPO_RAW/$f" -o "$DEST/$f"; done
fi
[ -f "$DEST/config.json" ] || cp "$DEST/config.example.json" "$DEST/config.json"
chmod +x "$DEST/start-termux.sh"

say "Adding the 'ytlegacy' command and a home-screen shortcut"
cat > "$PREFIX/bin/ytlegacy" <<EOF
#!$PREFIX/bin/bash
exec bash "$DEST/start-termux.sh" "\$@"
EOF
chmod +x "$PREFIX/bin/ytlegacy"
mkdir -p "$HOME/.shortcuts"
cat > "$HOME/.shortcuts/YT Legacy server" <<EOF
#!$PREFIX/bin/bash
exec bash "$DEST/start-termux.sh"
EOF
chmod +x "$HOME/.shortcuts/YT Legacy server"

say "Done"
echo "Start the server any time by typing:   ytlegacy"
echo "(With the Termux:Widget app you can also start it from a home-screen widget.)"
echo
echo "Tip: in Android settings, set Termux's battery use to 'Unrestricted' so it isn't stopped"
echo "while the screen is off."
