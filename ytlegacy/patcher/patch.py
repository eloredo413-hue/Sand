#!/usr/bin/env python3
"""YT Legacy patcher for the YouTube 4.0.8E APK (com.google.android.youtube, versionCode 4008).

The app still runs on old phones, but every service behind it is gone: the GData v2
API (gdata.youtube.com) shut down in 2015, and device registration went with it.
This patcher rewrites your own copy of the APK so that those requests go to a YT Legacy
server you run yourself (see ../server). The server rebuilds the old feeds from today's YouTube.

What it changes:
  * gdata.youtube.com (feeds, categories) -> your server, over plain http
  * device registration, search suggestions, captions, ad tags and stats pings -> your server
  * device-key AES unwrapping is skipped (the server sends the key in the clear)
  * package renamed to com.sand.ytlegacy so it installs next to the phone's built-in YouTube
  * a "YT Legacy setup" launcher icon is added to set the server address

Usage:  python3 patch.py <original.apk> [-o YouTube-Legacy.apk]
Needs:  java, apktool, javac, an android.jar, dx (or d8), zipalign, apksigner, keytool.
The output is for your own phone. Don't redistribute it: it is still Google's app.
"""
import argparse
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
NEW_PACKAGE = "com.sand.ytlegacy"
OLD_AUTHORITY = "com.google.android.youtube.SuggestionProvider"
NEW_AUTHORITY = NEW_PACKAGE + ".SuggestionProvider"
CFG = "Lcom/sand/ytlegacy/Cfg;"
EXPECTED_VERSION = "4008"

# const-string values whose register is passed through a Cfg helper right after it is loaded.
URL_REWRITES = {
    "https://www.google.com/youtube/accounts/registerDevice": "rw",
    "http://suggestqueries.google.com/complete/search?hl=%s&ds=yt&client=androidyt&hjson=t&oe=UTF-8&q=%s": "rw",
    "http://video.google.com/timedtext?hl=": "rw",
    "http://video.google.com/timedtext?hl=en&v=": "rw",
    "http://www.youtube.com/get_ad_tags?action_pre=1&version=2&v=": "rw",
    "http://video.google.com/s": "rw",
    "http://s2.youtube.com/s?ns=yt": "rw",
}
GDATA_FACTORY = "com/google/android/youtube/core/async/GDataRequestFactory.smali"
DEVICE_AUTH = "com/google/android/youtube/core/async/DeviceAuthorizer.smali"
BASE_APP = "com/google/android/youtube/core/BaseApplication.smali"
YT_APP = "com/google/android/youtube/app/YouTubeApplication.smali"


def log(msg):
    print("[patch] " + msg, flush=True)


def run(cmd, **kw):
    log("$ " + " ".join(cmd))
    subprocess.run(cmd, check=True, **kw)


def which(*names):
    for n in names:
        p = shutil.which(n)
        if p:
            return p
    return None


def find_android_jar():
    cands = [os.environ.get("ANDROID_JAR", "")]
    for root in ("/usr/lib/android-sdk/platforms", os.path.expanduser("~/Android/Sdk/platforms"),
                 os.path.join(os.environ.get("ANDROID_HOME", ""), "platforms"),
                 os.path.join(os.environ.get("LOCALAPPDATA", ""), "Android", "Sdk", "platforms")):
        if os.path.isdir(root):
            for d in sorted(os.listdir(root), reverse=True):
                cands.append(os.path.join(root, d, "android.jar"))
    for c in cands:
        if c and os.path.isfile(c):
            return c
    sys.exit("android.jar not found: set ANDROID_JAR")


def read(p):
    with open(p, encoding="utf-8") as f:
        return f.read()


def write(p, s):
    with open(p, "w", encoding="utf-8", newline="\n") as f:
        f.write(s)


def inject_after_const(text, value, helper, desc="(Ljava/lang/String;)Ljava/lang/String;"):
    """After every `const-string vX, "value"` insert vX = Cfg.helper(vX). Returns (text, count)."""
    pat = re.compile(r'^(\s*)const-string(?:/jumbo)? ([vp]\d+), "' + re.escape(value) + r'"\s*$', re.M)
    n = 0

    def sub(m):
        nonlocal n
        n += 1
        ind, reg = m.group(1), m.group(2)
        return (m.group(0) + "\n\n" + ind + "invoke-static/range {%s .. %s}, %s->%s%s\n\n" % (reg, reg, CFG, helper, desc)
                + ind + "move-result-object " + reg)
    return pat.sub(sub, text), n


def patch_smali(smali_root):
    total = 0
    # 1. Rewrite dead endpoints wherever they appear.
    for dirpath, _, files in os.walk(smali_root):
        for fn in files:
            if not fn.endswith(".smali"):
                continue
            p = os.path.join(dirpath, fn)
            s = read(p)
            if not any(u in s for u in URL_REWRITES) and OLD_AUTHORITY not in s:
                continue
            for url, helper in URL_REWRITES.items():
                s, n = inject_after_const(s, url, helper)
                if n:
                    log("  %s: %s x%d" % (os.path.relpath(p, smali_root), url.split("?")[0], n))
                    total += n
            if OLD_AUTHORITY in s:
                s = s.replace('"%s"' % OLD_AUTHORITY, '"%s"' % NEW_AUTHORITY)
                log("  %s: suggestion provider authority" % os.path.relpath(p, smali_root))
            write(p, s)

    # 2. GData base URIs: authority -> server, secure scheme -> http.
    p = os.path.join(smali_root, GDATA_FACTORY)
    s = read(p)
    s, n1 = inject_after_const(s, "gdata.youtube.com", "host")
    s, n2 = inject_after_const(s, "https", "scheme")
    if n1 < 2 or n2 != 1:
        sys.exit("GDataRequestFactory did not match (host x%d, https x%d): is this YouTube 4.0.8?" % (n1, n2))
    log("  GDataRequestFactory: gdata host x%d, https->http x%d" % (n1, n2))
    write(p, s)

    # 3. DeviceAuthorizer: the server sends the device key unencrypted, so skip the AES step.
    p = os.path.join(smali_root, DEVICE_AUTH)
    s = read(p)
    m = re.search(r"\.method private a\(Ljava/lang/String;\)\[B\n.*?\.end method", s, re.S)
    if not m:
        sys.exit("DeviceAuthorizer.a(String) not found")
    s = s[:m.start()] + (
        ".method private a(Ljava/lang/String;)[B\n"
        "    .locals 1\n\n"
        "    # YT Legacy: device key arrives as plain base64.\n"
        "    const/4 v0, 0x0\n\n"
        "    invoke-static {p1, v0}, Landroid/util/Base64;->decode(Ljava/lang/String;I)[B\n\n"
        "    move-result-object v0\n\n"
        "    return-object v0\n"
        ".end method") + s[m.end():]
    write(p, s)
    log("  DeviceAuthorizer: AES unwrap removed")

    # 4. Load the saved server address before anything builds a request.
    p = os.path.join(smali_root, BASE_APP)
    s = read(p)
    m = re.search(r"(\.method public final onCreate\(\)V\n\s*\.locals \d+\n)", s)
    if not m:
        sys.exit("BaseApplication.onCreate not found")
    s = s[:m.end()] + "\n    invoke-static {p0}, %s->init(Landroid/content/Context;)V\n" % CFG + s[m.end():]
    write(p, s)
    log("  BaseApplication.onCreate: Cfg.init")
    if total < 6:
        sys.exit("only %d endpoint rewrites matched; refusing to build a half-patched app" % total)


def patch_manifest(work):
    p = os.path.join(work, "AndroidManifest.xml")
    s = read(p)
    s = s.replace('android:authorities="%s"' % OLD_AUTHORITY, 'android:authorities="%s"' % NEW_AUTHORITY)
    setup = (
        '<activity android:name="com.sand.ytlegacy.SetupActivity" android:label="YT Legacy setup" '
        'android:icon="@mipmap/ic_launcher_youtube" android:theme="@android:style/Theme.Holo" '
        'android:exported="true">'
        '<intent-filter><action android:name="android.intent.action.MAIN"/>'
        '<category android:name="android.intent.category.LAUNCHER"/></intent-filter></activity>\n'
        '        <activity android:name=".app.honeycomb.Shell$HomeActivity"')
    if '<activity android:name=".app.honeycomb.Shell$HomeActivity"' not in s:
        sys.exit("manifest layout not recognised")
    s = s.replace('<activity android:name=".app.honeycomb.Shell$HomeActivity"', setup, 1)
    write(p, s)

    x = os.path.join(work, "res", "xml", "searchable.xml")
    if os.path.exists(x):
        write(x, read(x).replace(OLD_AUTHORITY, NEW_AUTHORITY))

    # Show "YouTube Legacy" so it can be told apart from the built-in app.
    for dirpath, _, files in os.walk(os.path.join(work, "res")):
        if "strings.xml" in files and os.path.basename(dirpath).startswith("values"):
            sp = os.path.join(dirpath, "strings.xml")
            t = read(sp)
            t2 = re.sub(r'(<string name="application_name">)[^<]*(</string>)', r"\1YouTube Legacy\2", t)
            if t2 != t:
                write(sp, t2)

    y = os.path.join(work, "apktool.yml")
    t = read(y).replace("renameManifestPackage: null", "renameManifestPackage: " + NEW_PACKAGE)
    write(y, t)
    log("manifest: package %s, setup activity, provider %s" % (NEW_PACKAGE, NEW_AUTHORITY))


def build_helper_dex(tmp, android_jar):
    src = os.path.join(HERE, "java")
    out = os.path.join(tmp, "helper-classes")
    os.makedirs(out)
    files = []
    for dp, _, fs in os.walk(src):
        files += [os.path.join(dp, f) for f in fs if f.endswith(".java")]
    run(["javac", "-source", "8", "-target", "8", "-nowarn", "-bootclasspath", android_jar, "-d", out] + files,
        stderr=subprocess.DEVNULL)
    dex = os.path.join(tmp, "helper.dex")
    dx = which("dx", "dalvik-exchange")
    if dx:
        run([dx, "--dex", "--min-sdk-version=13", "--output=" + dex, out])
    else:
        d8 = which("d8")
        if not d8:
            sys.exit("need dx or d8")
        classes = [os.path.join(dp, f) for dp, _, fs in os.walk(out) for f in fs if f.endswith(".class")]
        od = os.path.join(tmp, "d8out")
        os.makedirs(od)
        run([d8, "--min-api", "13", "--lib", android_jar, "--output", od] + classes)
        shutil.move(os.path.join(od, "classes.dex"), dex)
    return dex


def find_dx_jar():
    for c in ("/usr/share/java/com.android.dx.jar", "/usr/lib/android-sdk/build-tools/debian/dx.jar",
              os.environ.get("DX_JAR", "")):
        if c and os.path.isfile(c):
            return c
    return None


def merge_dex(tmp, built_apk, helper_dex):
    with zipfile.ZipFile(built_apk) as z:
        main = os.path.join(tmp, "app.dex")
        with open(main, "wb") as f:
            f.write(z.read("classes.dex"))
    merged = os.path.join(tmp, "classes.dex")
    jar = find_dx_jar()
    if not jar:
        sys.exit("com.android.dx.jar (DexMerger) not found: set DX_JAR")
    run(["java", "-cp", jar, "com.android.dx.merge.DexMerger", merged, main, helper_dex])
    out = os.path.join(tmp, "merged-unsigned.apk")
    with zipfile.ZipFile(built_apk) as zin, zipfile.ZipFile(out, "w") as zout:
        for info in zin.infolist():
            data = zin.read(info.filename)
            if info.filename == "classes.dex":
                with open(merged, "rb") as f:
                    data = f.read()
            if info.filename.startswith("META-INF/"):
                continue
            zout.writestr(info, data, compress_type=info.compress_type)
    return out


def ensure_keystore(path):
    if os.path.exists(path):
        return
    run(["keytool", "-genkeypair", "-keystore", path, "-storepass", "ytlegacy", "-keypass", "ytlegacy",
         "-alias", "ytlegacy", "-keyalg", "RSA", "-keysize", "2048", "-validity", "10000",
         "-dname", "CN=YT Legacy personal build"], stderr=subprocess.DEVNULL)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("apk", help="original YouTube 4.0.8E apk")
    ap.add_argument("-o", "--out", default="YouTube-Legacy-4.0.8.apk")
    ap.add_argument("--keystore", default=os.path.join(HERE, "ytlegacy.keystore"),
                    help="created on first run (password ytlegacy); keep it to sign updates")
    a = ap.parse_args()

    for tool in ("java", "javac", "apktool", "zipalign", "apksigner", "keytool"):
        if not which(tool):
            sys.exit("missing tool: " + tool)
    android_jar = find_android_jar()

    tmp = tempfile.mkdtemp(prefix="ytlegacy-")
    work = os.path.join(tmp, "app")
    run(["apktool", "d", "-f", "-o", work, a.apk])
    yml = read(os.path.join(work, "apktool.yml"))
    if "versionCode: '%s'" % EXPECTED_VERSION not in yml:
        log("warning: expected versionCode %s; the patch was written for 4.0.8E" % EXPECTED_VERSION)

    log("patching smali")
    patch_smali(os.path.join(work, "smali"))
    patch_manifest(work)

    built = os.path.join(tmp, "built.apk")
    run(["apktool", "b", "-o", built, work])
    helper = build_helper_dex(tmp, android_jar)
    merged = merge_dex(tmp, built, helper)

    aligned = os.path.join(tmp, "aligned.apk")
    run(["zipalign", "-f", "-p", "4", merged, aligned])
    ensure_keystore(a.keystore)
    run(["apksigner", "sign", "--ks", a.keystore, "--ks-pass", "pass:ytlegacy", "--ks-key-alias", "ytlegacy",
         "--min-sdk-version", "13", "--out", a.out, aligned])
    run(["apksigner", "verify", "--min-sdk-version", "13", a.out])
    shutil.rmtree(tmp, ignore_errors=True)
    log("done: " + os.path.abspath(a.out))


if __name__ == "__main__":
    main()
