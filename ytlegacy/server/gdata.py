"""Builds GData v2 Atom XML in the shape the YouTube 4.x Android app parses.

The app's parser matches qualified element names, so the prefixes below (media:, yt:, gd:,
app:, atom:, openSearch:) must be used exactly as written.
"""
from datetime import datetime, timezone
from xml.sax.saxutils import escape, quoteattr

NS = ('xmlns="http://www.w3.org/2005/Atom" '
      'xmlns:media="http://search.yahoo.com/mrss/" '
      'xmlns:openSearch="http://a9.com/-/spec/opensearch/1.1/" '
      'xmlns:gd="http://schemas.google.com/g/2005" '
      'xmlns:yt="http://gdata.youtube.com/schemas/2007" '
      'xmlns:app="http://www.w3.org/2007/app"')
YT = "http://gdata.youtube.com/schemas/2007"
KIND = "http://schemas.google.com/g/2005#kind"

CATEGORIES = [
    ("Film", "Film & Animation"), ("Autos", "Autos & Vehicles"), ("Music", "Music"),
    ("Animals", "Pets & Animals"), ("Sports", "Sports"), ("Travel", "Travel & Events"),
    ("Games", "Gaming"), ("Comedy", "Comedy"), ("People", "People & Blogs"),
    ("News", "News & Politics"), ("Entertainment", "Entertainment"), ("Education", "Education"),
    ("Howto", "Howto & Style"), ("Tech", "Science & Technology"),
]
# yt-dlp category name -> GData term
CATEGORY_TERMS = {label: term for term, label in CATEGORIES}
CATEGORY_TERMS.update({"Science & Technology": "Tech", "Nonprofits & Activism": "Nonprofit",
                       "Travel & Events": "Travel", "Gaming": "Games"})
REGIONS = ("AR AU BR CA CZ DE ES FR GB HK IE IL IN IT JP KR MX NL NZ PL RU SE TW US ZA")


def a(v):
    return quoteattr("" if v is None else str(v))


def t(v):
    return escape("" if v is None else str(v))


def iso(ts=None):
    if not ts:
        ts = datetime.now(timezone.utc)
    elif isinstance(ts, (int, float)):
        ts = datetime.fromtimestamp(ts, timezone.utc)
    return ts.strftime("%Y-%m-%dT%H:%M:%S.000Z")


def upload_time(v):
    if v.get("timestamp"):
        return iso(v["timestamp"])
    d = v.get("upload_date")
    if d and len(d) == 8:
        return "%s-%s-%sT12:00:00.000Z" % (d[:4], d[4:6], d[6:])
    return iso()


def video_entry(v, base, root=False):
    """v is a normalised video dict (see backend.normalise_video)."""
    vid = v["id"]
    title = v.get("title") or vid
    dur = int(v.get("duration") or 0)
    author = v.get("channel") or v.get("uploader") or "YouTube"
    uid = v.get("channel_id") or ""
    when = upload_time(v)
    term = CATEGORY_TERMS.get(v.get("category") or "", "Entertainment")
    label = dict(CATEGORIES).get(term, "Entertainment")
    views = int(v.get("view_count") or 0)
    likes = int(v.get("like_count") or 0)
    comments = int(v.get("comment_count") or 0)
    stream = "%s/ytlegacy/stream/%s.mp4" % (base, vid)
    out = []
    out.append("<entry %s>" % NS if root else "<entry>")
    out.append("<id>tag:youtube.com,2008:video:%s</id>" % t(vid))
    out.append("<published>%s</published><updated>%s</updated>" % (when, when))
    out.append('<category scheme="%s" term="%s#video"/>' % (KIND, YT))
    out.append('<category scheme="%s/categories.cat" term=%s label=%s/>' % (YT, a(term), a(label)))
    out.append("<title>%s</title>" % t(title))
    out.append('<content type="video/mp4" src=%s/>' % a(stream))
    out.append('<link rel="alternate" type="text/html" href=%s/>' % a("http://www.youtube.com/watch?v=" + vid))
    out.append('<link rel="%s#video.related" type="application/atom+xml" href=%s/>'
               % (YT, a("%s/feeds/api/videos/%s/related?v=2" % (base, vid))))
    out.append('<link rel="self" type="application/atom+xml" href=%s/>'
               % a("%s/feeds/api/videos/%s?v=2" % (base, vid)))
    out.append("<author><name>%s</name><uri>%s</uri><yt:userId>%s</yt:userId></author>"
               % (t(author), t("%s/feeds/api/users/%s" % (base, uid or author)), t(uid[2:] if uid.startswith("UC") else uid)))
    out.append('<yt:accessControl action="comment" permission="allowed"/>')
    out.append('<yt:accessControl action="embed" permission="allowed"/>')
    out.append('<yt:accessControl action="syndicate" permission="allowed"/>')
    out.append('<gd:comments><gd:feedLink rel="%s#comments" href=%s countHint="%d"/></gd:comments>'
               % (YT, a("%s/feeds/api/videos/%s/comments?v=2" % (base, vid)), comments))
    out.append("<media:group>")
    out.append('<media:category label=%s scheme="%s/categories.cat">%s</media:category>' % (a(label), YT, t(term)))
    # yt:format 3 is the app's 360p progressive MP4 slot (requested with format=2,3,8,9).
    out.append('<media:content url=%s type="video/mp4" medium="video" isDefault="true" expression="full" '
               'duration="%d" yt:format="3"/>' % (a(stream), dur))
    out.append('<media:credit role="uploader" scheme="urn:youtube" yt:display=%s>%s</media:credit>'
               % (a(author), t(uid or author)))
    out.append('<media:description type="plain">%s</media:description>' % t(v.get("description") or ""))
    out.append("<media:keywords>%s</media:keywords>" % t(", ".join((v.get("tags") or [])[:20])))
    out.append('<media:license type="text/html" href="http://www.youtube.com/t/terms">youtube</media:license>')
    out.append('<media:player url=%s/>' % a("http://www.youtube.com/watch?v=" + vid))
    for name, w, h in (("default", 120, 90), ("mqdefault", 320, 180), ("hqdefault", 480, 360), ("sddefault", 640, 480)):
        out.append('<media:thumbnail url=%s height="%d" width="%d" yt:name="%s"/>'
                   % (a("%s/vi/%s/%s.jpg" % (base, vid, name)), h, w, name))
    out.append('<media:title type="plain">%s</media:title>' % t(title))
    out.append('<yt:duration seconds="%d"/>' % dur)
    out.append("<yt:uploaded>%s</yt:uploaded>" % when)
    out.append("<yt:uploaderId>%s</yt:uploaderId>" % t(uid))
    out.append("<yt:videoid>%s</yt:videoid>" % t(vid))
    out.append("</media:group>")
    if likes:
        out.append('<gd:rating average="5.0" max="5" min="1" numRaters="%d" rel="http://schemas.google.com/g/2005#overall"/>' % likes)
    out.append('<yt:statistics favoriteCount="0" viewCount="%d"/>' % views)
    out.append('<yt:rating numDislikes="0" numLikes="%d"/>' % likes)
    out.append("</entry>")
    return "".join(out)


def feed(base, self_path, title, entries_xml, start, per_page, total, kind="video", extra=""):
    """Wrap pre-rendered <entry> strings in a v2 feed with openSearch paging and a next link."""
    out = ['<?xml version="1.0" encoding="UTF-8"?>', "<feed %s>" % NS]
    out.append("<id>tag:youtube.com,2008:%s</id>" % t(self_path))
    out.append("<updated>%s</updated>" % iso())
    out.append('<category scheme="%s" term="%s#%s"/>' % (KIND, YT, kind))
    out.append("<title>%s</title>" % t(title))
    out.append("<logo>http://www.gstatic.com/youtube/img/logo.png</logo>")
    out.append("<author><name>YouTube</name><uri>http://www.youtube.com/</uri></author>")
    out.append(extra)
    sep = "&" if "?" in self_path else "?"
    out.append('<link rel="self" type="application/atom+xml" href=%s/>' % a(base + self_path))
    if start + per_page <= total:
        nxt = "%s%s%sstart-index=%d&max-results=%d" % (base, strip_paging(self_path), sep, start + per_page, per_page)
        out.append('<link rel="next" type="application/atom+xml" href=%s/>' % a(nxt))
    out.append("<openSearch:totalResults>%d</openSearch:totalResults>" % total)
    out.append("<openSearch:startIndex>%d</openSearch:startIndex>" % start)
    out.append("<openSearch:itemsPerPage>%d</openSearch:itemsPerPage>" % per_page)
    out.extend(entries_xml)
    out.append("</feed>")
    return "".join(out)


def strip_paging(path):
    if "?" not in path:
        return path
    p, q = path.split("?", 1)
    keep = [kv for kv in q.split("&") if kv and not kv.startswith(("start-index=", "max-results="))]
    return p + ("?" + "&".join(keep) if keep else "")


def user_entry(c, base, root=True):
    """c: dict(id, name, description, avatar, subscribers, video_count)."""
    cid = c["id"]
    out = ['<?xml version="1.0" encoding="UTF-8"?>' if root else "", "<entry %s>" % NS if root else "<entry>"]
    out.append("<id>tag:youtube.com,2008:user:%s</id>" % t(cid))
    out.append("<published>%s</published><updated>%s</updated>" % (iso(), iso()))
    out.append('<category scheme="%s" term="%s#userProfile"/>' % (KIND, YT))
    out.append('<category scheme="%s/channeltypes.cat" term=""/>' % YT)
    out.append("<title>%s</title>" % t(c.get("name") or cid))
    out.append("<summary>%s</summary>" % t(c.get("description") or ""))
    out.append('<link rel="alternate" type="text/html" href=%s/>' % a("http://www.youtube.com/channel/" + cid))
    out.append('<link rel="self" type="application/atom+xml" href=%s/>' % a("%s/feeds/api/users/%s?v=2" % (base, cid)))
    out.append("<author><name>%s</name><uri>%s</uri><yt:userId>%s</yt:userId></author>"
               % (t(c.get("name") or cid), t("%s/feeds/api/users/%s" % (base, cid)), t(cid[2:] if cid.startswith("UC") else cid)))
    out.append('<gd:feedLink rel="%s#user.uploads" href=%s countHint="%d"/>'
               % (YT, a("%s/feeds/api/users/%s/uploads?v=2" % (base, cid)), int(c.get("video_count") or 0)))
    out.append('<gd:feedLink rel="%s#user.playlists" href=%s/>' % (YT, a("%s/feeds/api/users/%s/playlists?v=2" % (base, cid))))
    if c.get("avatar"):
        out.append("<media:thumbnail url=%s/>" % a("%s/img?u=%s" % (base, quote(c["avatar"]))))
    out.append('<yt:statistics lastWebAccess="%s" subscriberCount="%d" videoWatchCount="0" viewCount="0" totalUploadViews="0"/>'
               % (iso(), int(c.get("subscribers") or 0)))
    out.append("<yt:username display=%s>%s</yt:username>" % (a(c.get("name") or cid), t(cid)))
    out.append("</entry>")
    return "".join(out)


def playlist_entry(p, base):
    """p: dict(id, title, description, count, channel, channel_id, thumb_video)."""
    pid = p["id"]
    out = ["<entry>", "<id>tag:youtube.com,2008:user:%s:playlist:%s</id>" % (t(p.get("channel_id") or ""), t(pid))]
    out.append("<published>%s</published><updated>%s</updated>" % (iso(), iso()))
    out.append('<category scheme="%s" term="%s#playlistLink"/>' % (KIND, YT))
    out.append("<title>%s</title>" % t(p.get("title") or pid))
    out.append("<summary>%s</summary>" % t(p.get("description") or ""))
    out.append('<content type="application/atom+xml;type=feed" src=%s/>' % a("%s/feeds/api/playlists/%s?v=2" % (base, pid)))
    out.append('<link rel="alternate" type="text/html" href=%s/>' % a("http://www.youtube.com/playlist?list=" + pid))
    out.append("<author><name>%s</name><uri>%s</uri></author>"
               % (t(p.get("channel") or ""), t("%s/feeds/api/users/%s" % (base, p.get("channel_id") or ""))))
    out.append("<yt:countHint>%d</yt:countHint>" % int(p.get("count") or 0))
    if p.get("thumb_video"):
        out.append('<media:group><media:thumbnail url=%s height="90" width="120" yt:name="default"/>'
                   '<media:thumbnail url=%s height="360" width="480" yt:name="hqdefault"/></media:group>'
                   % (a("%s/vi/%s/default.jpg" % (base, p["thumb_video"])), a("%s/vi/%s/hqdefault.jpg" % (base, p["thumb_video"]))))
    out.append("<yt:playlistId>%s</yt:playlistId>" % t(pid))
    out.append("</entry>")
    return "".join(out)


def comment_entry(c, vid, base):
    out = ["<entry>", "<id>tag:youtube.com,2008:video:%s:comment:%s</id>" % (t(vid), t(c.get("id") or ""))]
    when = iso(c.get("timestamp"))
    out.append("<published>%s</published><updated>%s</updated>" % (when, when))
    out.append('<category scheme="%s" term="%s#comment"/>' % (KIND, YT))
    text = c.get("text") or ""
    out.append("<title>%s</title>" % t(text[:60]))
    out.append("<content>%s</content>" % t(text))
    out.append("<author><name>%s</name><uri>%s</uri></author>"
               % (t(c.get("author") or ""), t("%s/feeds/api/users/%s" % (base, c.get("author_id") or ""))))
    out.append("<yt:channelId>%s</yt:channelId>" % t(c.get("author_id") or ""))
    out.append("</entry>")
    return "".join(out)


def categories_xml(lang="en-US"):
    out = ['<?xml version="1.0" encoding="UTF-8"?>',
           '<app:categories xmlns:app="http://www.w3.org/2007/app" xmlns:atom="http://www.w3.org/2005/Atom" '
           'xmlns:yt="%s" fixed="yes" scheme="%s/categories.cat">' % (YT, YT)]
    for term, label in CATEGORIES:
        out.append('<atom:category term=%s label=%s xml:lang=%s><yt:assignable/><yt:browsable regions="%s"/></atom:category>'
                   % (a(term), a(label), a(lang), REGIONS))
    out.append("</app:categories>")
    return "".join(out)


def error_xml(code, reason):
    return ('<?xml version="1.0" encoding="UTF-8"?><errors xmlns="http://schemas.google.com/g/2005">'
            "<error><domain>yt:service</domain><code>%s</code><internalReason>%s</internalReason></error></errors>"
            % (t(code), t(reason)))


def quote(s):
    from urllib.parse import quote as q
    return q(s, safe="")
