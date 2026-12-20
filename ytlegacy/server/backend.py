"""Data source for the YT Legacy server: today's YouTube, read through yt-dlp.

Everything here returns plain dicts so the GData layer (gdata.py) never touches yt-dlp.
Results are cached in memory for a few minutes; stream URLs expire, so those are cached
for a shorter time and re-resolved on demand.
"""
import os
import re
import shutil
import threading
import time

try:
    import yt_dlp
except ImportError:  # the server prints install help on start
    yt_dlp = None

SEARCH_SP_WEEK_BY_VIEWS = "CAMSAggD"


class Cache:
    def __init__(self):
        self.d = {}
        self.lock = threading.Lock()

    def get(self, key):
        with self.lock:
            v = self.d.get(key)
            if v and v[0] > time.time():
                return v[1]
            return None

    def put(self, key, value, ttl):
        with self.lock:
            if len(self.d) > 2000:
                now = time.time()
                self.d = {k: v for k, v in self.d.items() if v[0] > now}
            self.d[key] = (time.time() + ttl, value)
        return value


def best_thumb(thumbs):
    if not thumbs:
        return None
    thumbs = [x for x in thumbs if x.get("url")]
    if not thumbs:
        return None
    thumbs.sort(key=lambda x: (x.get("width") or 0) * (x.get("height") or 0))
    for x in thumbs:
        if (x.get("width") or 0) >= 88:
            return x["url"]
    return thumbs[-1]["url"]


def normalise_video(e):
    """Map a yt-dlp info dict (full or flat) to the fields gdata.video_entry uses."""
    vid = e.get("id")
    if not vid or len(vid) != 11:
        return None
    cats = e.get("categories") or []
    return {
        "id": vid,
        "title": e.get("title"),
        "description": e.get("description") or "",
        "duration": e.get("duration") or 0,
        "channel": e.get("channel") or e.get("uploader"),
        "channel_id": e.get("channel_id") or e.get("uploader_id"),
        "view_count": e.get("view_count") or 0,
        "like_count": e.get("like_count") or 0,
        "comment_count": e.get("comment_count") or 0,
        "timestamp": e.get("timestamp") or e.get("release_timestamp"),
        "upload_date": e.get("upload_date"),
        "category": cats[0] if cats else None,
        "tags": e.get("tags") or [],
    }


class YouTube:
    def __init__(self, cfg):
        if yt_dlp is None:
            raise RuntimeError("yt-dlp is not installed: run  pip install -U yt-dlp")
        self.cfg = cfg
        self.cache = Cache()
        self.base_opts = {
            "quiet": True, "no_warnings": True, "skip_download": True,
            "noplaylist": True, "socket_timeout": 20,
        }
        if cfg.get("cookies"):
            self.base_opts["cookiefile"] = cfg["cookies"]
        # YouTube's player challenges need a JavaScript runtime. yt-dlp only tries Deno by default,
        # which Termux doesn't package, so enable whichever runtime is installed (Node.js on Termux).
        self.js_runtime = None
        for name, exe in (("deno", "deno"), ("node", "node"), ("bun", "bun"), ("quickjs", "qjs")):
            path = shutil.which(exe)
            if path:
                self.base_opts["js_runtimes"] = {name: {"path": path}}
                self.js_runtime = "%s (%s)" % (name, path)
                break
        try:
            import yt_dlp_ejs  # noqa: F401  the challenge solver scripts, normally installed with pip
        except ImportError:
            self.base_opts["remote_components"] = ["ejs:github"]

    # -- low level ---------------------------------------------------------------------------
    def _extract(self, url, flat=False, items=None, extra=None):
        opts = dict(self.base_opts)
        if flat:
            opts["extract_flat"] = "in_playlist"
            opts["noplaylist"] = False
        if items:
            opts["playlist_items"] = items
        if extra:
            opts.update(extra)
        with yt_dlp.YoutubeDL(opts) as ydl:
            return ydl.extract_info(url, download=False)

    def _flat_list(self, key, url, start, count, ttl=600):
        """Entries start..start+count-1 (1-based) of a playlist-like page."""
        ck = ("list", key, start, count)
        hit = self.cache.get(ck)
        if hit is not None:
            return hit
        info = self._extract(url, flat=True, items="%d:%d" % (start, start + count - 1))
        entries = [normalise_video(x) for x in (info.get("entries") or []) if x]
        entries = [x for x in entries if x]
        total = info.get("playlist_count") or 0
        meta = {"title": info.get("title"), "channel": info.get("channel") or info.get("uploader"),
                "channel_id": info.get("channel_id"), "description": info.get("description"),
                "thumbnails": info.get("thumbnails") or [], "followers": info.get("channel_follower_count")}
        return self.cache.put(ck, (entries, total, meta), ttl)

    # -- public ------------------------------------------------------------------------------
    def search(self, q, start, count, sp=None):
        from urllib.parse import quote_plus
        url = "https://www.youtube.com/results?search_query=" + quote_plus(q)
        if sp:
            url += "&sp=" + sp
        entries, _, _ = self._flat_list(("search", q, sp), url, start, count, ttl=900)
        # Search has no known size: advertise one more page while pages are full.
        total = start - 1 + len(entries) + (count if len(entries) >= count else 0)
        return entries, total

    def standard_feed(self, name, start, count):
        feeds = self.cfg.get("standard_feeds", {})
        spec = feeds.get(name) or feeds.get("default") or {"search": "music", "sp": SEARCH_SP_WEEK_BY_VIEWS}
        if spec.get("url"):
            entries, total, _ = self._flat_list(("feed", name), spec["url"], start, count, ttl=1800)
            return entries, total or start - 1 + len(entries)
        return self.search(spec.get("search", name), start, count, spec.get("sp"))

    def video(self, vid):
        hit = self.cache.get(("video", vid))
        if hit is not None:
            return hit
        info = self._extract("https://www.youtube.com/watch?v=" + vid)
        v = normalise_video(info)
        self.cache.put(("info", vid), info, 1800)
        return self.cache.put(("video", vid), v, 3600)

    def related(self, vid, start, count):
        v = self.video(vid)
        words = re.findall(r"[\w']+", v.get("title") or "")[:6]
        q = " ".join(words) or (v.get("channel") or "music")
        entries, total = self.search(q, start, count + 1)
        return [e for e in entries if e["id"] != vid][:count], total

    def channel_url(self, user):
        user = user.strip()
        if re.match(r"^UC[\w-]{22}$", user):
            return "https://www.youtube.com/channel/" + user
        if user.startswith("@"):
            return "https://www.youtube.com/" + user
        return "https://www.youtube.com/@" + user

    def uploads(self, user, start, count):
        entries, total, meta = self._flat_list(("uploads", user), self.channel_url(user) + "/videos", start, count)
        return entries, total or start - 1 + len(entries), meta

    def channel(self, user):
        hit = self.cache.get(("channel", user))
        if hit is not None:
            return hit
        entries, total, meta = self.uploads(user, 1, 1)
        thumbs = meta.get("thumbnails") or []
        avatar = None
        for th in thumbs:
            if th.get("id") in ("avatar_uncropped", "avatar"):
                avatar = th.get("url")
        if not avatar:
            avatar = best_thumb([x for x in thumbs if (x.get("width") or 0) == (x.get("height") or -1)])
        c = {"id": meta.get("channel_id") or user, "name": meta.get("channel") or meta.get("title") or user,
             "description": meta.get("description") or "", "avatar": avatar,
             "subscribers": meta.get("followers") or 0, "video_count": total}
        return self.cache.put(("channel", user), c, 3600)

    def playlists(self, user, start, count):
        ck = ("pl-raw", user, start, count)
        raw = self.cache.get(ck)
        if raw is None:
            info = self._extract(self.channel_url(user) + "/playlists", flat=True,
                                 items="%d:%d" % (start, start + count - 1))
            raw = []
            for x in info.get("entries") or []:
                if not x or not x.get("id"):
                    continue
                raw.append({"id": x["id"], "title": x.get("title"), "description": x.get("description"),
                            "count": x.get("playlist_count") or 0, "channel": info.get("channel"),
                            "channel_id": info.get("channel_id"), "thumb_video": None})
            self.cache.put(ck, raw, 1800)
        return raw, start - 1 + len(raw) + (count if len(raw) >= count else 0)

    def playlist(self, pid, start, count):
        entries, total, meta = self._flat_list(("playlist", pid), "https://www.youtube.com/playlist?list=" + pid, start, count)
        return entries, total or start - 1 + len(entries), meta

    def comments(self, vid, count):
        hit = self.cache.get(("comments", vid))
        if hit is not None:
            return hit
        n = str(max(1, min(int(self.cfg.get("max_comments", 30)), 100)))
        info = self._extract("https://www.youtube.com/watch?v=" + vid,
                             extra={"getcomments": True,
                                    "extractor_args": {"youtube": {"max_comments": [n, "0", "0", "0"],
                                                                   "comment_sort": ["top"]}}})
        out = [{"id": c.get("id"), "text": c.get("text"), "author": c.get("author"),
                "author_id": c.get("author_id"), "timestamp": c.get("timestamp")}
               for c in (info.get("comments") or []) if c.get("parent") in (None, "root")]
        return self.cache.put(("comments", vid), out, 1800)

    def suggest(self, q):
        """Search suggestions; returns a list of strings."""
        import json
        import urllib.request
        from urllib.parse import quote_plus
        url = ("https://suggestqueries-clients6.youtube.com/complete/search?client=youtube&ds=yt&hl=en&q="
               + quote_plus(q))
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        body = urllib.request.urlopen(req, timeout=8).read().decode("utf-8", "replace")
        m = re.search(r"\((.*)\)\s*$", body, re.S)
        data = json.loads(m.group(1) if m else body)
        return [x[0] if isinstance(x, list) else str(x) for x in data[1]][:10]

    # -- streams -----------------------------------------------------------------------------
    def stream(self, vid):
        """Returns ('url', url, headers) for a progressive MP4, or ('merge', format_spec) when only
        separate audio/video exist and the file has to be assembled locally."""
        hit = self.cache.get(("stream", vid))
        if hit is not None:
            return hit
        info = self.cache.get(("info", vid)) or self._extract("https://www.youtube.com/watch?v=" + vid)
        max_h = int(self.cfg.get("max_height", 360))
        best = None
        for f in info.get("formats") or []:
            if f.get("ext") != "mp4" or not f.get("url"):
                continue
            if f.get("vcodec") in (None, "none") or f.get("acodec") in (None, "none"):
                continue
            if not str(f.get("vcodec", "")).startswith("avc1"):
                continue
            if str(f.get("protocol", "https")) not in ("https", "http"):
                continue
            h = f.get("height") or 0
            if h > max_h:
                continue
            if best is None or h > (best.get("height") or 0):
                best = f
        if best is not None:
            res = ("url", best["url"], dict(best.get("http_headers") or {}), best.get("filesize"))
            return self.cache.put(("stream", vid), res, 1200)
        spec = "bv*[ext=mp4][vcodec^=avc1][height<=%d]+ba[ext=m4a]/b[ext=mp4][height<=%d]" % (max_h, max_h)
        return self.cache.put(("stream", vid), ("merge", spec, None, None), 1200)

    def download_merged(self, vid, spec, path):
        tmp = path + ".part-dl"
        opts = dict(self.base_opts)
        opts.update({"skip_download": False, "format": spec, "outtmpl": tmp + ".%(ext)s",
                     "merge_output_format": "mp4",
                     "postprocessor_args": {"merger": ["-movflags", "+faststart"]}})
        if self.cfg.get("transcode_baseline"):
            opts["postprocessors"] = [{"key": "FFmpegVideoConvertor", "preferedformat": "mp4"}]
            opts["postprocessor_args"] = {"videoconvertor": ["-c:v", "libx264", "-profile:v", "baseline",
                                                             "-level", "3.0", "-preset", "veryfast", "-c:a", "aac",
                                                             "-movflags", "+faststart"]}
        with yt_dlp.YoutubeDL(opts) as ydl:
            ydl.download(["https://www.youtube.com/watch?v=" + vid])
        produced = tmp + ".mp4"
        if not os.path.exists(produced):
            raise RuntimeError("download produced no mp4 (is ffmpeg installed?)")
        os.replace(produced, path)
