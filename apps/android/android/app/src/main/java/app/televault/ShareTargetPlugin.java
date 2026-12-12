package app.televault;

import android.content.ContentResolver;
import android.content.Intent;
import android.content.res.AssetFileDescriptor;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Parcelable;
import android.provider.OpenableColumns;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.List;

/**
 * "Share to TeleVault": remembers the files other apps send to us (Gallery, Files, ...) until the
 * web layer asks for them. The web layer then asks where to save them and uploads.
 */
@CapacitorPlugin(name = "ShareTarget")
public class ShareTargetPlugin extends Plugin {

    private static final List<Uri> pending = new ArrayList<>();

    /** Called by MainActivity for the launch intent and for every later one. */
    static synchronized void capture(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) return;
        List<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_SEND.equals(action)) {
            Uri u = stream(intent);
            if (u != null) uris.add(u);
        } else {
            ArrayList<Uri> many = Build.VERSION.SDK_INT >= 33
                ? intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri.class)
                : intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (many != null) uris.addAll(many);
        }
        for (Uri u : uris) if (u != null && ContentResolver.SCHEME_CONTENT.equals(u.getScheme()) && !pending.contains(u)) pending.add(u);
        // Handled: a rotation or resume must not deliver the same files again.
        intent.setAction(Intent.ACTION_MAIN);
        intent.removeExtra(Intent.EXTRA_STREAM);
    }

    private static Uri stream(Intent intent) {
        Parcelable p = Build.VERSION.SDK_INT >= 33
            ? intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class)
            : intent.getParcelableExtra(Intent.EXTRA_STREAM);
        return p instanceof Uri ? (Uri) p : null;
    }

    /** The files waiting to be saved (and forgets them). */
    @PluginMethod
    public void takeShared(PluginCall call) {
        List<Uri> list;
        synchronized (ShareTargetPlugin.class) {
            list = new ArrayList<>(pending);
            pending.clear();
        }
        ContentResolver cr = getContext().getContentResolver();
        JSArray items = new JSArray();
        for (Uri u : list) {
            String name = null;
            long size = 0;
            try (Cursor c = cr.query(u, new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE }, null, null, null)) {
                if (c != null && c.moveToFirst()) {
                    name = c.isNull(0) ? null : c.getString(0);
                    size = c.isNull(1) ? 0 : c.getLong(1);
                }
            } catch (Exception ignored) {
                // Some providers refuse the query; fall back below.
            }
            if (size <= 0) {
                try (AssetFileDescriptor fd = cr.openAssetFileDescriptor(u, "r")) {
                    if (fd != null && fd.getLength() > 0) size = fd.getLength();
                } catch (Exception ignored) {
                    // Unknown size: the web layer measures it.
                }
            }
            String mime = cr.getType(u);
            if (name == null || name.isEmpty()) {
                name = u.getLastPathSegment() == null ? "file" : u.getLastPathSegment();
                String ext = mime == null ? null : android.webkit.MimeTypeMap.getSingleton().getExtensionFromMimeType(mime);
                if (ext != null && !name.contains(".")) name = name + "." + ext;
            }
            JSObject o = new JSObject();
            o.put("uri", u.toString());
            o.put("name", name);
            o.put("size", size);
            o.put("mime", mime == null ? "application/octet-stream" : mime);
            items.put(o);
        }
        JSObject r = new JSObject();
        r.put("items", items);
        call.resolve(r);
    }
}
