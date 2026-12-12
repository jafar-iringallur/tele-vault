package app.televault;

import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Lists the camera folder (DCIM/Camera) through MediaStore. */
final class MediaQuery {

    private MediaQuery() {}

    /** Items added after `after` (seconds), oldest first, as JSON objects. */
    static JSONArray list(Context ctx, boolean images, boolean videos, long after, int limit) throws JSONException {
        JSONArray items = new JSONArray();
        List<String> types = new ArrayList<>();
        if (images) types.add(String.valueOf(MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE));
        if (videos) types.add(String.valueOf(MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO));
        if (types.isEmpty()) return items;

        Uri base = MediaStore.Files.getContentUri("external");
        String pathCol = Build.VERSION.SDK_INT >= 29 ? MediaStore.MediaColumns.RELATIVE_PATH : MediaStore.MediaColumns.DATA;
        String pathMatch = Build.VERSION.SDK_INT >= 29 ? "DCIM/Camera/%" : "%/DCIM/Camera/%";
        String selection =
            MediaStore.Files.FileColumns.MEDIA_TYPE + " IN (" + String.join(",", types) + ") AND " +
            pathCol + " LIKE ? AND " + MediaStore.MediaColumns.DATE_ADDED + " > ? AND " +
            MediaStore.MediaColumns.SIZE + " > 0";
        String[] args = new String[] { pathMatch, String.valueOf(after) };
        String[] cols = new String[] {
            MediaStore.Files.FileColumns._ID,
            MediaStore.Files.FileColumns.MEDIA_TYPE,
            MediaStore.MediaColumns.DISPLAY_NAME,
            MediaStore.MediaColumns.MIME_TYPE,
            MediaStore.MediaColumns.SIZE,
            MediaStore.MediaColumns.DATE_ADDED,
            MediaStore.MediaColumns.DATE_MODIFIED,
            MediaStore.MediaColumns.DATE_TAKEN
        };
        ContentResolver cr = ctx.getContentResolver();
        try (Cursor c = cr.query(base, cols, selection, args, MediaStore.MediaColumns.DATE_ADDED + " ASC, " + MediaStore.Files.FileColumns._ID + " ASC")) {
            while (c != null && c.moveToNext() && items.length() < limit) {
                long id = c.getLong(0);
                int type = c.getInt(1);
                boolean video = type == MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO;
                Uri root = video ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI : MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
                JSONObject o = new JSONObject();
                o.put("id", id);
                o.put("uri", ContentUris.withAppendedId(root, id).toString());
                o.put("kind", video ? "video" : "image");
                o.put("name", c.getString(2));
                o.put("mime", c.getString(3));
                o.put("size", c.getLong(4));
                o.put("dateAdded", c.getLong(5));
                long taken = c.isNull(7) ? 0 : c.getLong(7);
                o.put("takenAt", taken > 0 ? taken : c.getLong(6) * 1000);
                items.put(o);
            }
        }
        return items;
    }
}
