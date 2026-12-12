package app.televault;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;
import java.util.List;

/**
 * Lists the photos and videos in the camera folder so the web app can back them up. The files
 * themselves are read by the web layer (through Capacitor's content proxy) and encrypted there.
 */
@CapacitorPlugin(
    name = "CameraBackup",
    permissions = {
        @Permission(alias = "images", strings = { Manifest.permission.READ_MEDIA_IMAGES }),
        @Permission(alias = "videos", strings = { Manifest.permission.READ_MEDIA_VIDEO }),
        @Permission(alias = "legacy", strings = { Manifest.permission.READ_EXTERNAL_STORAGE }),
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
    }
)
public class CameraBackupPlugin extends Plugin {

    private String[] aliases(boolean images, boolean videos) {
        List<String> a = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= 33) {
            if (images) a.add("images");
            if (videos) a.add("videos");
        } else {
            a.add("legacy");
        }
        return a.toArray(new String[0]);
    }

    private boolean granted(boolean images, boolean videos) {
        for (String alias : aliases(images, videos)) {
            if (getPermissionState(alias) != com.getcapacitor.PermissionState.GRANTED) return false;
        }
        return true;
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("images", granted(true, false));
        r.put("videos", granted(false, true));
        call.resolve(r);
    }

    @PluginMethod
    public void requestAccess(PluginCall call) {
        boolean images = call.getBoolean("images", true);
        boolean videos = call.getBoolean("videos", false);
        if (granted(images, videos)) {
            status(call);
            return;
        }
        requestPermissionForAliases(aliases(images, videos), call, "accessResult");
    }

    @PermissionCallback
    private void accessResult(PluginCall call) {
        status(call);
    }

    /**
     * Camera-folder items added after `afterDate` (seconds), oldest first.
     * Args: images, videos (booleans), afterDate (number), limit (number).
     */
    @PluginMethod
    public void list(PluginCall call) {
        boolean images = call.getBoolean("images", true);
        boolean videos = call.getBoolean("videos", false);
        long after = call.getData().optLong("afterDate", 0);
        int limit = call.getInt("limit", 500);
        if (!granted(images, videos)) {
            call.reject("Allow access to photos first.");
            return;
        }
        JSObject r = new JSObject();
        try {
            r.put("items", new JSArray(MediaQuery.list(getContext(), images, videos, after, limit).toString()));
        } catch (Exception e) {
            call.reject("Could not read the camera folder.");
            return;
        }
        call.resolve(r);
    }

    /** Saves the settings and schedules (or cancels) the automatic backup. */
    @PluginMethod
    public void configure(PluginCall call) {
        BackupScheduler.save(
            getContext(),
            call.getBoolean("enabled", false),
            call.getBoolean("images", true),
            call.getBoolean("videos", false),
            call.getBoolean("wifiOnly", true),
            call.getBoolean("chargingOnly", false)
        );
        call.resolve();
    }

    /** Android 13+: permission to show the backup notification. Best effort. */
    @PluginMethod
    public void requestNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == com.getcapacitor.PermissionState.GRANTED) {
            call.resolve(new JSObject().put("granted", true));
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationsResult");
    }

    @PermissionCallback
    private void notificationsResult(PluginCall call) {
        call.resolve(new JSObject().put("granted", getPermissionState("notifications") == com.getcapacitor.PermissionState.GRANTED));
    }
}
