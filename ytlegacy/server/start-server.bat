@echo off
cd /d "%~dp0"
python -m pip install -q -U yt-dlp yt-dlp-ejs
python server.py %*
pause
