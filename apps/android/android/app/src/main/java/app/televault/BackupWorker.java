package app.televault;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.annotation.NonNull;
import androidx.concurrent.futures.CallbackToFutureAdapter;
import androidx.core.app.NotificationCompat;
import androidx.work.ForegroundInfo;
import androidx.work.ListenableWorker;
import androidx.work.WorkerParameters;
import com.google.common.util.concurrent.ListenableFuture;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;
import org.json.JSONObject;

/**
 * The automatic backup. Android starts it after a new photo appears. It opens the app's own web
 * page in a hidden WebView (no screen), where the same TypeScript code resumes the remembered
 * session, encrypts and uploads the new files, and reports back through `TVBackground.done`.
 */
public class BackupWorker extends ListenableWorker {

    private static final String CHANNEL = "camera-backup";
    private static final int NOTE_PROGRESS = 4201;
    private static final int NOTE_RESULT = 4202;
    private static final long MAX_MS = 55 * 60_000L;

    private WebView web;
    private PowerManager.WakeLock wake;
    private CallbackToFutureAdapter.Completer<Result> completer;
    private boolean finished = false;
    private final Handler main = new Handler(Looper.getMainLooper());

    public BackupWorker(@NonNull Context ctx, @NonNull WorkerParameters params) {
        super(ctx, params);
    }

    @NonNull
    @Override
    public ListenableFuture<Result> startWork() {
        Context ctx = getApplicationContext();
        if (!getInputData().getBoolean(BackupScheduler.RUN, false)) {
            // Woken by a new photo. Queue the next trigger, then hand the real work to an
            // expedited job, which Android allows to run as a foreground service.
            BackupScheduler.apply(ctx, false);
            BackupScheduler.runNow(ctx);
            return CallbackToFutureAdapter.getFuture(c -> {
                c.set(Result.success());
                return "trigger";
            });
        }
        return CallbackToFutureAdapter.getFuture(c -> {
            completer = c;
            if (MainActivity.visible) {
                // The open app backs up by itself, but look again later in case it is closed by then.
                BackupScheduler.runSoon(ctx);
                finish(Result.success(), null);
                return "skipped";
            }
            // Expedited runs stay alive on their own (and on Android 11 and older WorkManager
            // makes them a foreground service through getForegroundInfoAsync).
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "televault:backup");
            wake.acquire(MAX_MS + 60_000L);
            main.post(this::startWeb);
            main.postDelayed(() -> finish(Result.retry(), "Backup took too long and will try again."), MAX_MS);
            return "backup";
        });
    }

    @NonNull
    @Override
    public ListenableFuture<ForegroundInfo> getForegroundInfoAsync() {
        return CallbackToFutureAdapter.getFuture(c -> {
            c.set(foregroundInfo(getApplicationContext(), "Checking for new photos…"));
            return "foreground";
        });
    }

    private void startWeb() {
        Context ctx = getApplicationContext();
        web = new WebView(ctx);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        if ((ctx.getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            // Debug builds can talk to a plain-http dev server.
            s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        }
        web.addJavascriptInterface(new Bridge(ctx), "TVBackground");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                return serve(ctx, r.getUrl());
            }
        });
        web.loadUrl("https://localhost/index.html?bg=1");
    }

    /** Serves the bundled web app and, for the uploader, camera files from MediaStore. */
    private static WebResourceResponse serve(Context ctx, Uri url) {
        // Only the app's own origin (https://localhost). The dev server is http://localhost:PORT.
        if (!"https".equals(url.getScheme()) || !"localhost".equals(url.getHost()) || url.getPort() != -1) return null;
        String path = url.getPath() == null ? "/" : url.getPath();
        try {
            if (path.startsWith("/_tv_content_/")) {
                Uri content = Uri.parse(Uri.decode(path.substring("/_tv_content_/".length())));
                // Only MediaStore items: this page must never read arbitrary files.
                if (!ContentResolver.SCHEME_CONTENT.equals(content.getScheme()) || !"media".equals(content.getAuthority())) {
                    return new WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", new HashMap<>(), null);
                }
                InputStream in = ctx.getContentResolver().openInputStream(content);
                String type = ctx.getContentResolver().getType(content);
                return new WebResourceResponse(type == null ? "application/octet-stream" : type, null, in);
            }
            String asset = "public" + (path.equals("/") ? "/index.html" : path);
            InputStream in;
            try {
                in = ctx.getAssets().open(asset);
            } catch (IOException e) {
                asset = "public/index.html";
                in = ctx.getAssets().open(asset);
            }
            return new WebResourceResponse(mime(asset), "utf-8", in);
        } catch (Exception e) {
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", new HashMap<>(), null);
        }
    }

    private static String mime(String name) {
        if (name.endsWith(".js") || name.endsWith(".mjs")) return "text/javascript";
        if (name.endsWith(".css")) return "text/css";
        if (name.endsWith(".html")) return "text/html";
        if (name.endsWith(".wasm")) return "application/wasm";
        if (name.endsWith(".json") || name.endsWith(".webmanifest")) return "application/json";
        if (name.endsWith(".svg")) return "image/svg+xml";
        if (name.endsWith(".woff2")) return "font/woff2";
        return "application/octet-stream";
    }

    /** Called from the hidden page; runs on a WebView thread. */
    public class Bridge {
        private final Context ctx;

        Bridge(Context ctx) {
            this.ctx = ctx;
        }

        @JavascriptInterface
        public String status() {
            return "{\"images\":true,\"videos\":true}";
        }

        @JavascriptInterface
        public String list(String args) {
            try {
                JSONObject a = new JSONObject(args);
                JSONObject out = new JSONObject();
                out.put("items", MediaQuery.list(ctx, a.optBoolean("images", true), a.optBoolean("videos", false), a.optLong("afterDate", 0), a.optInt("limit", 500)));
                return out.toString();
            } catch (Exception e) {
                return "{\"items\":[]}";
            }
        }

        @JavascriptInterface
        public void done(String result) {
            main.post(() -> {
                String note = null;
                Result r = Result.success();
                try {
                    JSONObject j = new JSONObject(result);
                    String st = j.optString("status");
                    int up = j.optInt("uploaded", 0);
                    if ("ok".equals(st) || "partial".equals(st)) {
                        if (up > 0) note = up + (up == 1 ? " new item backed up." : " new items backed up.");
                        if ("partial".equals(st)) {
                            note = (note == null ? "" : note + " ") + j.optInt("failed", 0) + " will be retried.";
                            r = Result.retry();
                        }
                    } else if ("locked".equals(st)) {
                        note = "Open TeleVault to unlock and continue the camera backup.";
                    } else if ("error".equals(st)) {
                        note = "Camera backup could not finish. It will try again.";
                        r = Result.retry();
                    }
                } catch (Exception ignored) {
                    // Treat an unreadable report as done.
                }
                finish(r, note);
            });
        }
    }

    private void finish(Result r, String note) {
        main.post(() -> {
            if (finished) return;
            finished = true;
            main.removeCallbacksAndMessages(null);
            if (web != null) {
                web.destroy();
                web = null;
            }
            if (wake != null && wake.isHeld()) wake.release();
            if (note != null) notify(getApplicationContext(), NOTE_RESULT, "Camera backup", note);
            completer.set(r);
        });
    }

    // ---- notifications ------------------------------------------------------------------------

    private static void ensureChannel(Context ctx) {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Camera backup", NotificationManager.IMPORTANCE_LOW);
            ctx.getSystemService(NotificationManager.class).createNotificationChannel(ch);
        }
    }

    private static android.app.Notification build(Context ctx, String text, boolean ongoing) {
        ensureChannel(ctx);
        Intent open = new Intent(ctx, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(ctx, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_backup)
            .setContentTitle("TeleVault")
            .setContentText(text)
            .setOngoing(ongoing)
            .setAutoCancel(!ongoing)
            .setContentIntent(pi)
            .build();
    }

    private ForegroundInfo foregroundInfo(Context ctx, String text) {
        android.app.Notification n = build(ctx, text, true);
        return Build.VERSION.SDK_INT >= 29
            ? new ForegroundInfo(NOTE_PROGRESS, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
            : new ForegroundInfo(NOTE_PROGRESS, n);
    }

    private static void notify(Context ctx, int id, String title, String text) {
        try {
            ctx.getSystemService(NotificationManager.class).notify(id, build(ctx, text, false));
        } catch (SecurityException ignored) {
            // Notifications not allowed: stay silent.
        }
    }
}
