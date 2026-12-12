package app.televault;

import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.UUID;
import org.json.JSONObject;

/**
 * "Send a copy": the web layer decrypts a file piece by piece into a private cache folder, then
 * asks Android to open its share sheet with the finished files. Copies are deleted on the next
 * start and before the next send.
 */
@CapacitorPlugin(name = "ShareOut")
public class ShareOutPlugin extends Plugin {

    private File root() {
        File r = new File(getContext().getCacheDir(), "share-out");
        //noinspection ResultOfMethodCallIgnored
        r.mkdirs();
        return r;
    }

    private static void deleteTree(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteTree(k);
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }

    @Override
    public void load() {
        deleteTree(new File(getContext().getCacheDir(), "share-out"));
    }

    /** Starts a copy. Returns an id for the following calls. */
    @PluginMethod
    public void begin(PluginCall call) {
        String name = call.getString("name", "file").replaceAll("[\\\\/:*?\"<>|]", "_");
        if (name.isEmpty() || name.equals(".") || name.equals("..")) name = "file";
        String id = UUID.randomUUID().toString();
        File dir = new File(root(), id);
        if (!dir.mkdirs()) {
            call.reject("Could not prepare the file.");
            return;
        }
        JSObject r = new JSObject();
        r.put("id", id);
        r.put("name", name);
        call.resolve(r);
    }

    private File find(String id, String name) {
        if (id == null || id.contains("/") || id.contains("..")) return null;
        return new File(new File(root(), id), name);
    }

    @PluginMethod
    public void append(PluginCall call) {
        File f = find(call.getString("id"), call.getString("name", "file"));
        String data = call.getString("data");
        if (f == null || data == null) {
            call.reject("Bad request.");
            return;
        }
        try (FileOutputStream out = new FileOutputStream(f, true)) {
            out.write(Base64.decode(data, Base64.NO_WRAP));
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not write the file (is the phone full?).");
        }
    }

    /** Throws away a copy that was not finished. */
    @PluginMethod
    public void discard(PluginCall call) {
        String id = call.getString("id");
        if (id != null && !id.contains("/") && !id.contains("..")) deleteTree(new File(root(), id));
        call.resolve();
    }

    /** Opens the Android share sheet with the finished copies. */
    @PluginMethod
    public void share(PluginCall call) {
        try {
            JSArray items = call.getArray("items");
            ArrayList<Uri> uris = new ArrayList<>();
            String type = null;
            for (int i = 0; i < items.length(); i++) {
                JSONObject o = items.getJSONObject(i);
                File f = find(o.getString("id"), o.getString("name"));
                if (f == null || !f.exists()) continue;
                uris.add(FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f));
                String mime = o.optString("mime", "application/octet-stream");
                type = type == null ? mime : (type.equals(mime) ? type : (type.split("/")[0].equals(mime.split("/")[0]) ? type.split("/")[0] + "/*" : "*/*"));
            }
            if (uris.isEmpty()) {
                call.reject("Nothing to send.");
                return;
            }
            Intent send = new Intent(uris.size() == 1 ? Intent.ACTION_SEND : Intent.ACTION_SEND_MULTIPLE);
            send.setType(type == null ? "*/*" : type);
            if (uris.size() == 1) send.putExtra(Intent.EXTRA_STREAM, uris.get(0));
            else send.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
            ClipData clip = ClipData.newRawUri("", uris.get(0));
            for (int i = 1; i < uris.size(); i++) clip.addItem(new ClipData.Item(uris.get(i)));
            send.setClipData(clip);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(send, null);
            chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(chooser);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open the share sheet.");
        }
    }
}
