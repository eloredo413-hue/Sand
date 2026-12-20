#!/bin/sh
cd "$(dirname "$0")"
python3 -m pip install -q -U --user yt-dlp 2>/dev/null || python3 -m pip install -q -U yt-dlp
exec python3 server.py "$@"
