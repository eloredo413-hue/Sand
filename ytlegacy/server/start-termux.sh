#!/data/data/com.termux/files/usr/bin/bash
# Starts the YT Legacy server in Termux and keeps the phone awake while it runs.
cd "$(dirname "$0")"
if command -v termux-wake-lock >/dev/null 2>&1; then
    termux-wake-lock
    trap 'termux-wake-unlock' EXIT
    trap 'exit 0' INT TERM
fi
echo "Checking for yt-dlp updates..."
python -m pip install -q -U --disable-pip-version-check yt-dlp yt-dlp-ejs >/dev/null 2>&1 || echo "(update check skipped: no internet?)"
python server.py "$@"
