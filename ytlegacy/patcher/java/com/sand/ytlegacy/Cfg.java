package com.sand.ytlegacy;

import android.content.Context;
import android.content.SharedPreferences;

/**
 * Runtime configuration injected into the patched app.
 *
 * The patcher rewrites every dead Google endpoint the app uses so that the
 * string passes through {@link #rw(String)} (full URLs) or {@link #host(String)}
 * (bare GData authority) before it is used. Both answer with the address of the
 * user's YT Legacy server, which is set in {@link SetupActivity}.
 */
public final class Cfg {
    public static final String PREFS = "ytlegacy";
    public static final String KEY_SERVER = "server";
    public static final String DEFAULT_SERVER = "192.168.1.100:8080";

    private static volatile String server = DEFAULT_SERVER;

    private Cfg() {}

    /** Called at the very start of YouTubeApplication.onCreate(). */
    public static void init(Context ctx) {
        try {
            SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            server = clean(p.getString(KEY_SERVER, DEFAULT_SERVER));
        } catch (Throwable t) {
            server = DEFAULT_SERVER;
        }
    }

    public static boolean isConfigured(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).contains(KEY_SERVER);
    }

    public static void save(Context ctx, String value) {
        server = clean(value);
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY_SERVER, server).commit();
    }

    public static String server() {
        return server;
    }

    /** "host:port" with any scheme or trailing slash removed. */
    static String clean(String s) {
        if (s == null) return DEFAULT_SERVER;
        s = s.trim();
        if (s.startsWith("http://")) s = s.substring(7);
        if (s.startsWith("https://")) s = s.substring(8);
        while (s.endsWith("/")) s = s.substring(0, s.length() - 1);
        return s.length() == 0 ? DEFAULT_SERVER : s;
    }

    /** Replaces the GData authority (gdata.youtube.com) with the server. */
    public static String host(String original) {
        return server;
    }

    /** Points a full URL (or URL prefix / format string) at the server, keeping its path. */
    public static String rw(String url) {
        if (url == null) return null;
        int start = url.indexOf("://");
        if (start < 0) return url;
        int slash = url.indexOf('/', start + 3);
        String path = slash < 0 ? "" : url.substring(slash);
        return "http://" + server + path;
    }

    /** Forces the secure GData base URI back to plain http. */
    public static String scheme(String original) {
        return "http";
    }
}
