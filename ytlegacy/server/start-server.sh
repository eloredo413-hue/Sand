#!/bin/sh
cd "$(dirname "$0")"
python3 -m pip install -q -U --user yt-dlp yt-dlp-ejs 2>/dev/null || python3 -m pip install -q -U yt-dlp yt-dlp-ejs
exec python3 server.py "$@"
