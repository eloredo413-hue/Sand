# YT Legacy: a revival patch for YouTube 4.0.8 (Android 4.0)

YouTube 4.0.8E still installs and opens on Android 4.0 phones such as the Galaxy S3, but every list stays
empty and nothing plays. That's because the services behind it are gone:

| What the app calls | Status |
| --- | --- |
| `gdata.youtube.com/feeds/api/...` (GData v2: every feed, search, video page, channel, playlist and comment) | shut down in 2015 |
| `www.google.com/youtube/accounts/registerDevice` (runs before any GData request) | gone |
| `suggestqueries.google.com ... client=androidyt` | old format |
| `video.google.com/timedtext`, `get_ad_tags`, stats pings | gone |
| Video streams | came from the GData feed; current YouTube streams need modern TLS, which Android 4.0 can't do |

The patch has two halves:

* **`patcher/`** rewrites your copy of the APK so that all of the above go to a server you run, over plain
  http. It also skips the device-key AES step, renames the package to `com.sand.ytlegacy` (so it installs
  next to the S3's built-in YouTube without uninstalling it), and adds a **YT Legacy setup** icon where you
  type the server address.
* **`server/`** is a small Python server that speaks the old GData v2 API. It builds the feeds from today's
  YouTube using [yt-dlp](https://github.com/yt-dlp/yt-dlp), and relays thumbnails and video to the phone.

## 1. Run the server (on a PC on the same Wi-Fi)

1. Install Python 3.9 or newer, and [ffmpeg](https://ffmpeg.org/download.html) (recommended: without it,
   videos that have no ready-made 360p MP4 won't play).
2. Start it:
   * Windows: double-click `server/start-server.bat`
   * macOS/Linux: `server/start-server.sh`
3. It prints a line like `On the phone, enter: 192.168.1.23:8080`. Allow it through the firewall if asked.

The computer has to stay on while you watch, because the video passes through it. Any always-on machine
works, such as a Raspberry Pi, or a newer Android phone with Termux (see below).

YouTube now requires a JavaScript runtime to unlock video streams. The server finds and enables Deno,
Node.js, Bun or QuickJS automatically, whichever is installed (yt-dlp on its own only looks for Deno).
Install [Node.js](https://nodejs.org) or [Deno](https://deno.com) on the PC if the server warns that none
was found.

### Or: run the server on a newer Android phone with Termux

The Galaxy S3 itself can't run it, because Termux needs Android 7 or newer. A second phone or tablet can.

1. Install **Termux** from [F-Droid](https://f-droid.org/packages/com.termux/) or
   [its GitHub releases](https://github.com/termux/termux-app/releases). The Play Store version is outdated.
2. Open Termux and paste:
   ```sh
   curl -fsSL https://raw.githubusercontent.com/eloredo413-hue/sand/claude/laughing-babbage-gjtdqb/ytlegacy/server/termux-install.sh | bash
   ```
   (Or copy `ytlegacy-server.zip` to the phone, run `termux-setup-storage`, then
   `cd ~/storage/downloads && unzip ytlegacy-server.zip && bash server/termux-install.sh`.)
   This installs Python, Node.js, ffmpeg and yt-dlp, and copies the server to `~/ytlegacy`.
3. Start it with `ytlegacy`. It holds a wake lock while running, checks for yt-dlp updates, and prints
   the address to type into **YT Legacy setup**. Stop it with Ctrl+C (Termux's on-screen CTRL key, then C).

There are two ways to connect the S3:

* **Same Wi-Fi**: both phones join your Wi-Fi, and you use the address marked `Wi-Fi/LAN`.
* **Hotspot (no router needed)**: turn on the Termux phone's hotspot, connect the S3 to it, then start
  (or restart) the server and use the address marked `hotspot`. Set the hotspot band to **2.4 GHz**,
  because the S3 can't join 5 GHz-only hotspots. Videos then come over the server phone's mobile data,
  which uses roughly 300 to 500 MB per hour at 360p.

Tips for Termux:

* In Android settings, set Termux's **battery** use to **Unrestricted**, or Android may stop it while the
  screen is off.
* For a home-screen button, install **Termux:Widget** and add its widget. The installer has already
  created a "YT Legacy server" shortcut for it.
* If Termux closes with `[Process completed (signal 9)]` on Android 12 or newer, turn on
  **Developer options → Disable child process restrictions**.
* The video cache is limited to 1 GB on Termux. Change `max_cache_mb` in `~/ytlegacy/config.json`.
* Update the server files with `curl -fsSL <the same URL> | bash -s -- --update`.

## 2. Install the patched app

Either use the prebuilt `YouTube-Legacy-4.0.8.apk`, or build it from your own APK:

```sh
python3 patcher/patch.py com.google.android.youtube_4.0.8E-4008.apk -o YouTube-Legacy-4.0.8.apk
```

(This needs java, javac, apktool, zipalign, apksigner and an `android.jar`. On Debian/Ubuntu:
`apt install apktool aapt zipalign apksigner dalvik-exchange android-sdk-platform-23 default-jdk`.)

On the phone, turn on **Settings > Security > Unknown sources**, then install the APK.

## 3. Connect

Open **YT Legacy setup**, type the address the server printed, tap **Test**, then **Save and restart**.
**YouTube Legacy** then opens with working home feeds, search, video pages, related videos, channels,
playlists, comments, search suggestions and playback.

## What works and what doesn't

| Works | Doesn't |
| --- | --- |
| Home / standard feeds* | Signing in with your Google account (subscriptions, likes, history, uploads) |
| Search and search suggestions | Captions |
| Watching video (360p H.264 by default) | Live streams |
| Related videos** | YouTube Remote / TV pairing |
| Channels, uploads, playlists | |
| Comments (top 30) | |

\* YouTube removed its public Trending list, so each standard feed is a search you can change in
`server/config.json` (copy `config.example.json`). `sp` is YouTube's search-filter code; `CAMSAggD` means
"this week, sorted by views".
\*\* YouTube no longer exposes related videos, so they come from a search on the video's title.

Settings in `config.json`:

* `max_height`: highest resolution to send (360 is the safest for 2012 phones; 480 or 720 work on an S3
  when a matching file exists).
* `transcode_baseline`: set it to `true` for phones that only decode H.264 Baseline. It needs ffmpeg and
  makes the first play of each video slower.
* `max_cache_mb`: disk space for videos that had to be assembled locally (default 2000, or 1000 on Termux).
* `cookies`: path to a cookies.txt file, if YouTube starts asking yt-dlp to "confirm you're not a bot".

When videos stop resolving, update yt-dlp first (`pip install -U yt-dlp`), because YouTube changes often.

## Notes

* Only patch an APK you already have, and keep the result for your own devices. The patched app is still
  Google's code, so don't redistribute it.
* The server listens on your local network with no password. Don't expose it to the internet.
* Testing without internet: `python3 server/server.py --mock` serves sample data.
