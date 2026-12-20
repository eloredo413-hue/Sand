#!/usr/bin/env python3
"""YT Legacy server: brings the YouTube 4.0.8 Android app back to life.

Run it on a computer on the same Wi-Fi as the phone:
    pip install -U yt-dlp
    python3 server.py            (or: python3 server.py --port 8080)
Then open "YT Legacy setup" on the phone and type the address this prints.

It answers the old GData v2 API the app speaks (feeds, search, video entries, channels,
playlists, comments, categories, device registration, suggestions), and serves thumbnails
and the video itself over plain http, because Android 4.0 can't do today's TLS.
"""
import argparse
import base64
import json
import os
import re
import secrets
import shutil
import socket
import sys
import threading
import traceback
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gdata  # noqa: E402

VERSION = "1.0"
HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_CONFIG = {
    "max_height": 360,
    "max_comments": 30,
    "transcode_baseline": False,
    "cookies": "",
    "cache_dir": "cache",
    "max_cache_mb": 1000 if "com.termux" in os.environ.get("PREFIX", "") else 2000,
    "standard_feeds": {
        "default": {"search": "music", "sp": "CAMSAggD"},
        "most_popular": {"search": "music", "sp": "CAMSAggD"},
        "recently_featured": {"search": "new music video", "sp": "CAISAggD"},
        "most_viewed": {"search": "official video", "sp": "CAMSAggE"},
        "top_rated": {"search": "best of", "sp": "CAESAggE"},
        "most_discussed": {"search": "news today", "sp": "CAMSAggC"},
    },
}
IMG_HOSTS = re.compile(r"^https://([\w-]+\.)*(ytimg\.com|ggpht\.com|googleusercontent\.com)/")
FEED_RE = re.compile(r"^/feeds/api/standardfeeds/(?:([A-Z]{2})/)?(\w+?)(?:_(\w+))?$")

backend = None
CONFIG = dict(DEFAULT_CONFIG)
downloads = {}
downloads_lock = threading.Lock()


def load_config(path):
    cfg = json.loads(json.dumps(DEFAULT_CONFIG))
    if path and os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            user = json.load(f)
        for k, v in user.items():
            if isinstance(v, dict) and isinstance(cfg.get(k), dict):
                cfg[k].update(v)
            else:
                cfg[k] = v
    return cfg


def paging(qs, default=25):
    try:
        start = max(1, int(qs.get("start-index", ["1"])[0]))
    except ValueError:
        start = 1
    try:
        count = max(1, min(50, int(qs.get("max-results", [str(default)])[0])))
    except ValueError:
        count = default
    return start, count


class Handler(BaseHTTPRequestHandler):
    server_version = "YTLegacy/" + VERSION
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        sys.stderr.write("[%s] %s\n" % (self.address_string(), fmt % args))

    # -- plumbing ----------------------------------------------------------------------------
    @property
    def base(self):
        host = self.headers.get("Host") or "%s:%d" % self.server.server_address[:2]
        return "http://" + host

    def send(self, code, body, ctype="application/atom+xml; charset=UTF-8", headers=None):
        if isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("GData-Version", "2.1")
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def fail(self, code, reason):
        self.send(code, gdata.error_xml("ServiceUnavailable" if code >= 500 else "ResourceNotFoundException", reason),
                  "application/vnd.google.gdata.error+xml")

    def do_HEAD(self):
        self.do_GET()

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length:
            self.rfile.read(length)
        path = urlparse(self.path).path
        if path.endswith("/registerDevice"):
            return self.register_device()
        # Writes (ratings, favourites, subscriptions, uploads) need a Google account: accept and ignore.
        self.send(201, '<?xml version="1.0" encoding="UTF-8"?><entry xmlns="http://www.w3.org/2005/Atom"/>')

    do_PUT = do_POST

    def do_DELETE(self):
        self.send(200, "", "text/plain")

    def do_GET(self):
        u = urlparse(self.path)
        path = unquote(u.path)
        qs = parse_qs(u.query)
        try:
            self.route(path, qs)
        except BrokenPipeError:
            pass
        except Exception as e:  # report to the app as a GData error, and to the console in full
            traceback.print_exc()
            try:
                self.fail(503, "%s: %s" % (type(e).__name__, e))
            except Exception:
                pass

    # -- routes ------------------------------------------------------------------------------
    def route(self, path, qs):
        if path == "/ytlegacy/ping":
            return self.send(200, "ytlegacy %s" % VERSION, "text/plain")
        if path in ("/", "/ytlegacy"):
            return self.send(200, "YT Legacy server %s is running. Enter this address in the phone's "
                                  "\"YT Legacy setup\" app.\n" % VERSION, "text/plain")
        if path.endswith("/registerDevice"):
            return self.register_device()
        if path.startswith("/schemas/2007/categories.cat"):
            return self.send(200, gdata.categories_xml((qs.get("hl") or ["en-US"])[0]))
        if path.startswith("/complete/search"):
            return self.suggest(qs)
        if path.startswith("/vi/"):
            return self.thumbnail(path)
        if path == "/img":
            return self.image((qs.get("u") or [""])[0])
        if path.startswith("/ytlegacy/stream/"):
            return self.stream(path.rsplit("/", 1)[-1].split(".")[0])
        if path in ("/timedtext", "/get_ad_tags", "/s"):
            # No captions, no ads; stats pings are dropped.
            return self.send(204 if path == "/s" else 404, "", "text/plain")
        if path.startswith("/feeds/api/"):
            return self.feeds(path, qs)
        return self.fail(404, "unknown path " + path)

    def feeds(self, path, qs):
        base = self.base
        start, count = paging(qs)
        rel = self.path[len(""):]  # self link keeps the original query
        m = FEED_RE.match(path)
        if m:
            name = m.group(2) + ("_" + m.group(3) if m.group(3) else "")
            entries, total = backend.standard_feed(name, start, count)
            if not entries and m.group(3):
                entries, total = backend.search(m.group(3), start, count, "CAMSAggD")
            return self.video_feed(rel, name.replace("_", " ").title(), entries, start, count, total)

        parts = [p for p in path.split("/") if p][2:]  # after feeds/api
        if parts == ["videos"]:
            q = (qs.get("q") or [""])[0].strip()
            if not q:
                entries, total = backend.standard_feed("most_popular", start, count)
            else:
                entries, total = backend.search(q, start, count)
            return self.video_feed(rel, "Search: " + q, entries, start, count, total)
        if len(parts) >= 2 and parts[0] == "videos":
            vid = parts[1]
            if len(parts) == 2:
                v = backend.video(vid)
                self.prefetch(vid)
                return self.send(200, '<?xml version="1.0" encoding="UTF-8"?>' + gdata.video_entry(v, base, root=True))
            if parts[2] == "related":
                entries, total = backend.related(vid, start, count)
                return self.video_feed(rel, "Related videos", entries, start, count, total)
            if parts[2] == "comments" and len(parts) == 3:
                comments = backend.comments(vid, count)
                page = comments[start - 1:start - 1 + count]
                xml = gdata.feed(base, rel, "Comments", [gdata.comment_entry(c, vid, base) for c in page],
                                 start, count, len(comments), kind="comment")
                return self.send(200, xml)
            return self.empty_feed(rel, "videos")
        if parts == ["channels"]:
            return self.empty_feed(rel, "channel")
        if len(parts) >= 2 and parts[0] == "users":
            user = parts[1]
            if user == "default":
                # Signed-in feeds (subscriptions, favourites, history...) need a Google login.
                return self.empty_feed(rel, "video")
            if len(parts) == 2:
                return self.send(200, gdata.user_entry(backend.channel(user), base))
            what = parts[2]
            if what == "uploads":
                entries, total, meta = backend.uploads(user, start, count)
                return self.video_feed(rel, "Uploads by " + (meta.get("channel") or user), entries, start, count, total)
            if what == "playlists":
                pls, total = backend.playlists(user, start, count)
                xml = gdata.feed(base, rel, "Playlists", [gdata.playlist_entry(p, base) for p in pls],
                                 start, count, total, kind="playlistLink")
                return self.send(200, xml)
            return self.empty_feed(rel, "video")
        if len(parts) == 2 and parts[0] == "playlists":
            entries, total, meta = backend.playlist(parts[1], start, count)
            extra = "<yt:playlistId>%s</yt:playlistId>" % gdata.t(parts[1])
            return self.video_feed(rel, meta.get("title") or "Playlist", entries, start, count, total,
                                   kind="playlist", extra=extra)
        return self.empty_feed(rel, "video")

    def video_feed(self, rel, title, entries, start, count, total, kind="video", extra=""):
        xml = gdata.feed(self.base, rel, title, [gdata.video_entry(v, self.base) for v in entries],
                         start, count, max(total, start - 1 + len(entries)), kind=kind, extra=extra)
        self.send(200, xml)

    def empty_feed(self, rel, kind):
        self.send(200, gdata.feed(self.base, rel, "", [], 1, 25, 0, kind=kind))

    def register_device(self):
        key = base64.b64encode(secrets.token_bytes(20)).decode()
        self.send(200, "DeviceId=ytlegacy%s\nDeviceKey=%s\n" % (secrets.token_hex(6), key), "text/plain")

    def suggest(self, qs):
        q = (qs.get("q") or [""])[0]
        try:
            words = backend.suggest(q) if q else []
        except Exception as e:
            self.log_message("suggest failed: %s", e)
            words = []
        self.send(200, json.dumps([q, [[w, "0", "0"] for w in words]]), "application/json; charset=UTF-8")

    # -- media -------------------------------------------------------------------------------
    def thumbnail(self, path):
        m = re.match(r"^/vi/([\w-]{11})/(\w+)\.jpg$", path)
        if not m:
            return self.fail(404, "bad thumbnail")
        self.proxy("https://i.ytimg.com/vi/%s/%s.jpg" % m.groups(), {}, cache_secs=86400,
                   fallback="https://i.ytimg.com/vi/%s/hqdefault.jpg" % m.group(1))

    def image(self, url):
        if not IMG_HOSTS.match(url):
            return self.fail(404, "image host not allowed")
        self.proxy(url, {}, cache_secs=86400)

    def proxy(self, url, headers, cache_secs=0, fallback=None):
        h = {"User-Agent": "Mozilla/5.0"}
        h.update(headers or {})
        rng = self.headers.get("Range")
        if rng:
            h["Range"] = rng
        try:
            resp = urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=30)
        except urllib.error.HTTPError as e:
            if fallback and e.code == 404:
                return self.proxy(fallback, headers, cache_secs)
            return self.send(e.code, "", "text/plain")
        with resp:
            self.send_response(resp.status)
            for k in ("Content-Type", "Content-Length", "Content-Range", "Accept-Ranges", "Last-Modified"):
                if resp.headers.get(k):
                    self.send_header(k, resp.headers[k])
            if cache_secs:
                self.send_header("Cache-Control", "max-age=%d" % cache_secs)
            self.end_headers()
            if self.command == "HEAD":
                return
            shutil.copyfileobj(resp, self.wfile, 64 * 1024)

    def prefetch(self, vid):
        """Resolve the stream while the user is still looking at the video page."""
        def work():
            try:
                kind, spec, _, _ = backend.stream(vid)
                if kind == "merge":
                    self.ensure_merged(vid, spec)
            except Exception as e:
                sys.stderr.write("prefetch %s failed: %s\n" % (vid, e))
        threading.Thread(target=work, daemon=True).start()

    def ensure_merged(self, vid, spec):
        cache = os.path.join(HERE, CONFIG.get("cache_dir") or "cache")
        os.makedirs(cache, exist_ok=True)
        path = os.path.join(cache, vid + ".mp4")
        if os.path.exists(path):
            return path
        with downloads_lock:
            ev = downloads.get(vid)
            owner = ev is None
            if owner:
                ev = downloads[vid] = threading.Event()
        if owner:
            try:
                prune_cache(cache, int(CONFIG.get("max_cache_mb") or 2000))
                backend.download_merged(vid, spec, path)
            finally:
                ev.set()
                with downloads_lock:
                    downloads.pop(vid, None)
        else:
            ev.wait(900)
        if not os.path.exists(path):
            raise RuntimeError("could not build a playable file for " + vid)
        return path

    def stream(self, vid):
        if not re.match(r"^[\w-]{11}$", vid):
            return self.fail(404, "bad id")
        kind, url, headers, _ = backend.stream(vid)
        if kind == "url":
            return self.proxy(url, headers)
        self.serve_file(self.ensure_merged(vid, url))

    def serve_file(self, path):
        size = os.path.getsize(path)
        start, end = 0, size - 1
        rng = self.headers.get("Range")
        m = re.match(r"bytes=(\d*)-(\d*)", rng or "")
        if m and (m.group(1) or m.group(2)):
            if m.group(1):
                start = int(m.group(1))
                if m.group(2):
                    end = min(int(m.group(2)), size - 1)
            else:
                start = max(0, size - int(m.group(2)))
        if start > end:
            self.send_response(416)
            self.send_header("Content-Range", "bytes */%d" % size)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        self.send_response(206 if m else 200)
        self.send_header("Content-Type", "video/mp4")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        if m:
            self.send_header("Content-Range", "bytes %d-%d/%d" % (start, end, size))
        self.end_headers()
        if self.command == "HEAD":
            return
        with open(path, "rb") as f:
            f.seek(start)
            left = end - start + 1
            while left > 0:
                chunk = f.read(min(left, 256 * 1024))
                if not chunk:
                    break
                self.wfile.write(chunk)
                left -= len(chunk)


PROC_NET_DEV = "/proc/net/dev"
PROC_NET_ARP = "/proc/net/arp"
PROC_NET_ROUTE = "/proc/net/route"


def _read_lines(path):
    try:
        with open(path) as f:
            return f.read().splitlines()
    except OSError:
        return []


def _iface_names():
    """Interface names from /proc, which works on Android where netlink is restricted."""
    names = []
    for line in _read_lines(PROC_NET_DEV)[2:]:
        if ":" in line:
            names.append(line.split(":", 1)[0].strip())
    try:
        names += [n for _, n in socket.if_nameindex()]
    except (OSError, AttributeError):
        pass
    return list(dict.fromkeys(names))


def _is_up(name):
    try:
        with open("/sys/class/net/%s/operstate" % name) as f:
            return f.read().strip() in ("up", "unknown")
    except OSError:
        return False


def arp_neighbours(path=PROC_NET_ARP):
    """[(ip, device)] for devices this phone has talked to on the local network."""
    out = []
    for line in _read_lines(path)[1:]:
        parts = line.split()
        if len(parts) >= 6 and parts[3] != "00:00:00:00:00:00":
            out.append((parts[0], parts[5]))
    return out


def _iface_ipv4(name):
    try:
        import fcntl
        import struct
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            packed = fcntl.ioctl(s.fileno(), 0x8915, struct.pack("256s", name[:15].encode()))  # SIOCGIFADDR
        finally:
            s.close()
        return socket.inet_ntoa(packed[20:24])
    except (OSError, ImportError):
        return None


def iface_kind(name):
    n = name.lower()
    if n.startswith(("swlan", "ap", "softap", "wlan1", "wifi_ap", "rndis", "bt-pan")):
        return "hotspot"
    if n.startswith(("wlan", "wl", "en", "eth")):
        return "Wi-Fi/LAN"
    return None  # lo, mobile data (rmnet, ccmni), VPN (tun) and the rest can't be reached by the phone


def lan_addresses():
    """[(ip, label)] for addresses the other phone can reach, hotspot first."""
    found = {}
    names = _iface_names()
    for name in names:
        kind = iface_kind(name)
        ip = _iface_ipv4(name) if kind else None
        if ip and not ip.startswith("127."):
            found[ip] = "%s, %s" % (kind, name)

    has_hotspot = any(v.startswith("hotspot") for v in found.values())
    if not has_hotspot:
        # Some Android versions hide interface addresses from apps. A device that joins the
        # hotspot appears in the ARP table, and the hotspot's own address is the .1 of its subnet.
        for ip, dev in arp_neighbours():
            if iface_kind(dev) == "hotspot" and ip.count(".") == 3:
                gw = ip.rsplit(".", 1)[0] + ".1"
                found.setdefault(gw, "hotspot, %s" % dev)
                has_hotspot = True
    if not has_hotspot:
        # Hotspot is switched on but nothing has connected yet: use Samsung's usual address.
        for name in names:
            if iface_kind(name) == "hotspot" and _is_up(name):
                found.setdefault("192.168.43.1", "hotspot, %s (connect the other phone to confirm)" % name)
                break
    if not any(v.startswith("hotspot") for v in found.values()):
        # Android hides the details needed to find it, so show the usual hotspot address.
        found.setdefault("192.168.43.1", "hotspot, usual address: confirm with the S3's Wi-Fi Gateway")
    return sorted(found.items(), key=lambda kv: (not kv[1].startswith("hotspot"), kv[0]))


def prune_cache(cache, keep_mb):
    """Delete the least recently used videos until the cache fits in keep_mb."""
    try:
        files = [os.path.join(cache, f) for f in os.listdir(cache) if f.endswith(".mp4")]
        files.sort(key=lambda f: os.stat(f).st_atime)
        total = sum(os.path.getsize(f) for f in files)
        while files and total > keep_mb * 1024 * 1024:
            f = files.pop(0)
            total -= os.path.getsize(f)
            os.remove(f)
    except OSError as e:
        sys.stderr.write("cache cleanup: %s\n" % e)


IS_TERMUX = "com.termux" in os.environ.get("PREFIX", "")


def main():
    global backend, CONFIG
    ap = argparse.ArgumentParser(description="YT Legacy server")
    ap.add_argument("--port", type=int, default=8080)
    ap.add_argument("--bind", default="0.0.0.0")
    ap.add_argument("--config", default=os.path.join(HERE, "config.json"))
    ap.add_argument("--mock", action="store_true", help="serve built-in sample data (for testing, no internet)")
    a = ap.parse_args()
    CONFIG = load_config(a.config)
    if a.mock:
        from mock_backend import Mock
        backend = Mock()
    else:
        from backend import YouTube
        try:
            backend = YouTube(CONFIG)
        except RuntimeError as e:
            sys.exit(str(e))
    srv = ThreadingHTTPServer((a.bind, a.port), Handler)
    srv.daemon_threads = True
    print("YT Legacy server %s listening on port %d" % (VERSION, a.port))
    addrs = lan_addresses()
    for ip, label in addrs:
        print("  On the phone, enter:  %s:%d   (%s)" % (ip, a.port, label))
    if not addrs:
        print("  No Wi-Fi or hotspot address found. Connect this device to Wi-Fi or turn on its hotspot,")
        print("  then restart the server.")
    if not a.mock:
        if not backend.js_runtime:
            print("  WARNING: no JavaScript runtime found, so most videos won't play. Install Node.js"
                  + ("  (pkg install nodejs)" if IS_TERMUX else " or Deno."))
        else:
            print("  JavaScript runtime: " + backend.js_runtime)
    if not shutil.which("ffmpeg"):
        print("  (ffmpeg not found: videos without a 360p MP4 file won't play. Install ffmpeg to fix.)")
    print("  Press Ctrl+C to stop.")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
