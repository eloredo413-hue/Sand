"""Offline stand-in for backend.YouTube, used by `server.py --mock` and the tests."""
import os
import struct


def _video(i):
    return {"id": "mock%07d" % i, "title": "Sample video %d" % i, "description": "Offline sample <%d> & co" % i,
            "duration": 60 + i, "channel": "Sample Channel", "channel_id": "UCmockmockmockmockmock00",
            "view_count": 1000 * i, "like_count": 10 * i, "comment_count": 2, "timestamp": 1700000000 + i,
            "upload_date": None, "category": "Music", "tags": ["sample", "test"]}


class Mock:
    def __init__(self):
        self.calls = []

    def _page(self, start, count, total=60):
        n = max(0, min(count, total - start + 1))
        return [_video(start + k) for k in range(n)], total

    def search(self, q, start, count, sp=None):
        self.calls.append(("search", q))
        return self._page(start, count)

    def standard_feed(self, name, start, count):
        self.calls.append(("feed", name))
        return self._page(start, count)

    def video(self, vid):
        v = _video(1)
        v["id"] = vid
        return v

    def related(self, vid, start, count):
        return self._page(start, count, 20)

    def uploads(self, user, start, count):
        e, t = self._page(start, count, 30)
        return e, t, {"channel": "Sample Channel"}

    def channel(self, user):
        return {"id": "UCmockmockmockmockmock00", "name": "Sample Channel", "description": "About",
                "avatar": "https://yt3.ggpht.com/mock=s88", "subscribers": 1234, "video_count": 30}

    def playlists(self, user, start, count):
        return [{"id": "PLmock1", "title": "Mix", "description": "", "count": 3, "channel": "Sample Channel",
                 "channel_id": "UCmockmockmockmockmock00", "thumb_video": None}], 1

    def playlist(self, pid, start, count):
        e, t = self._page(start, count, 3)
        return e, t, {"title": "Mix"}

    def comments(self, vid, count):
        return [{"id": "c1", "text": "Nice <video>", "author": "Someone", "author_id": "UCx", "timestamp": 1700000000}]

    def suggest(self, q):
        return [q + " one", q + " two"]

    def stream(self, vid):
        return ("merge", "mock", None, None)

    def download_merged(self, vid, spec, path):
        # A tiny file with an MP4-style header, enough to test Range handling.
        with open(path + ".tmp", "wb") as f:
            f.write(struct.pack(">I4s", 24, b"ftyp") + b"isom\x00\x00\x02\x00isomiso2")
            f.write(os.urandom(200000))
        os.replace(path + ".tmp", path)
