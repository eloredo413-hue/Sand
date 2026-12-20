@echo off
cd /d "%~dp0"
python -m pip install -q -U yt-dlp
python server.py %*
pause
