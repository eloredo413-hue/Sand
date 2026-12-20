package com.sand.ytlegacy;

import android.app.Activity;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.graphics.Typeface;
import android.os.Bundle;
import android.os.Handler;
import android.text.InputType;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** "YT Legacy setup" launcher entry: lets the user type the server address and test it. */
public class SetupActivity extends Activity {
    private EditText input;
    private TextView status;
    private final Handler ui = new Handler();

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Cfg.init(this);
        int pad = (int) (16 * getResources().getDisplayMetrics().density);

        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(pad, pad, pad, pad);

        TextView title = new TextView(this);
        title.setText("YT Legacy server");
        title.setTextSize(22);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        col.addView(title);

        TextView help = new TextView(this);
        help.setText("Type the address of the computer running the YT Legacy server, "
                + "for example 192.168.1.100:8080. The server window prints this address when it starts. "
                + "The phone and the computer must be on the same Wi-Fi.");
        help.setPadding(0, pad / 2, 0, pad);
        col.addView(help);

        input = new EditText(this);
        input.setSingleLine(true);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setText(Cfg.server());
        col.addView(input, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT));

        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        Button test = new Button(this);
        test.setText("Test");
        Button save = new Button(this);
        save.setText("Save and restart");
        row.addView(test);
        row.addView(save);
        col.addView(row);

        status = new TextView(this);
        status.setPadding(0, pad, 0, 0);
        col.addView(status);

        test.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                runTest(Cfg.clean(input.getText().toString()));
            }
        });
        save.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                Cfg.save(SetupActivity.this, input.getText().toString());
                // The GData base URL is fixed when the app process starts, so restart the process
                // and reopen YouTube a moment later.
                Intent i = new Intent(Intent.ACTION_MAIN);
                i.setClassName(getPackageName(), "com.google.android.youtube.app.honeycomb.Shell$HomeActivity");
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                PendingIntent pi = PendingIntent.getActivity(SetupActivity.this, 0, i, PendingIntent.FLAG_CANCEL_CURRENT);
                AlarmManager am = (AlarmManager) getSystemService(ALARM_SERVICE);
                am.set(AlarmManager.RTC, System.currentTimeMillis() + 700, pi);
                finish();
                android.os.Process.killProcess(android.os.Process.myPid());
            }
        });

        ScrollView scroll = new ScrollView(this);
        scroll.addView(col);
        setContentView(scroll);
    }

    private void runTest(final String server) {
        status.setText("Connecting to " + server + " ...");
        new Thread() {
            public void run() {
                String msg;
                try {
                    HttpURLConnection c = (HttpURLConnection) new URL("http://" + server + "/ytlegacy/ping").openConnection();
                    c.setConnectTimeout(6000);
                    c.setReadTimeout(6000);
                    int code = c.getResponseCode();
                    InputStream in = c.getInputStream();
                    byte[] buf = new byte[256];
                    int n = in.read(buf);
                    in.close();
                    String body = n > 0 ? new String(buf, 0, n, "UTF-8").trim() : "";
                    msg = code == 200 && body.startsWith("ytlegacy")
                            ? "OK: the server answered (" + body + ")."
                            : "Something answered, but it is not the YT Legacy server (HTTP " + code + ").";
                } catch (Throwable t) {
                    msg = "Could not reach " + server + ": " + t.getMessage()
                            + "\nCheck the address, that the server is running and that both devices are on the same Wi-Fi.";
                }
                final String m = msg;
                ui.post(new Runnable() {
                    public void run() {
                        status.setText(m);
                    }
                });
            }
        }.start();
    }
}
