package app.televault;

import android.content.Context;
import android.content.SharedPreferences;
import android.provider.MediaStore;
import androidx.work.Constraints;
import androidx.work.Data;
import androidx.work.ExistingWorkPolicy;
import androidx.work.OutOfQuotaPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import java.util.concurrent.TimeUnit;

/**
 * Asks Android to wake the backup job when a new photo or video appears. There is no polling: the
 * system watches MediaStore and starts the job only after a change.
 */
final class BackupScheduler {

    private static final String WORK = "tv-camera-backup";
    private static final String PREFS = "tv_backup";
    /** Input flag: this run does the backup (the content-triggered one only hands off). */
    static final String RUN = "run";

    private BackupScheduler() {}

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static void save(Context c, boolean enabled, boolean images, boolean videos, boolean wifiOnly, boolean chargingOnly) {
        prefs(c).edit()
            .putBoolean("enabled", enabled)
            .putBoolean("images", images)
            .putBoolean("videos", videos)
            .putBoolean("wifiOnly", wifiOnly)
            .putBoolean("chargingOnly", chargingOnly)
            .apply();
        apply(c, true);
    }

    /** Schedule (or cancel) from the saved settings. `replace` starts afresh; otherwise it queues after the running job. */
    static void apply(Context c, boolean replace) {
        SharedPreferences p = prefs(c);
        WorkManager wm = WorkManager.getInstance(c);
        boolean images = p.getBoolean("images", true);
        boolean videos = p.getBoolean("videos", false);
        if (!p.getBoolean("enabled", false) || (!images && !videos)) {
            wm.cancelUniqueWork(WORK);
            return;
        }
        Constraints.Builder b = new Constraints.Builder()
            .setRequiredNetworkType(p.getBoolean("wifiOnly", true) ? NetworkType.UNMETERED : NetworkType.CONNECTED)
            .setRequiresBatteryNotLow(true)
            .setRequiresCharging(p.getBoolean("chargingOnly", false))
            // Batch a burst of photos into one run.
            .setTriggerContentUpdateDelay(30, TimeUnit.SECONDS)
            .setTriggerContentMaxDelay(5, TimeUnit.MINUTES);
        if (images) b.addContentUriTrigger(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, true);
        if (videos) b.addContentUriTrigger(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, true);
        OneTimeWorkRequest req = new OneTimeWorkRequest.Builder(BackupWorker.class).setConstraints(b.build()).build();
        wm.enqueueUniqueWork(WORK, replace ? ExistingWorkPolicy.REPLACE : ExistingWorkPolicy.APPEND_OR_REPLACE, req);
    }

    /** One more look in a couple of minutes, for when a trigger fired while the app was open. */
    static void runSoon(Context c) {
        SharedPreferences p = prefs(c);
        if (!p.getBoolean("enabled", false)) return;
        Constraints.Builder b = new Constraints.Builder()
            .setRequiredNetworkType(p.getBoolean("wifiOnly", true) ? NetworkType.UNMETERED : NetworkType.CONNECTED)
            .setRequiresBatteryNotLow(true)
            .setRequiresCharging(p.getBoolean("chargingOnly", false));
        OneTimeWorkRequest req = new OneTimeWorkRequest.Builder(BackupWorker.class)
            .setInputData(new Data.Builder().putBoolean(RUN, true).build())
            .setConstraints(b.build())
            .setInitialDelay(2, TimeUnit.MINUTES)
            .build();
        WorkManager.getInstance(c).enqueueUniqueWork(WORK + "-soon", ExistingWorkPolicy.REPLACE, req);
    }

    /** Starts the backup now as expedited work (allowed to run as a foreground service). */
    static void runNow(Context c) {
        SharedPreferences p = prefs(c);
        if (!p.getBoolean("enabled", false)) return;
        Constraints.Builder b = new Constraints.Builder()
            .setRequiredNetworkType(p.getBoolean("wifiOnly", true) ? NetworkType.UNMETERED : NetworkType.CONNECTED)
            .setRequiresCharging(p.getBoolean("chargingOnly", false));
        OneTimeWorkRequest req = new OneTimeWorkRequest.Builder(BackupWorker.class)
            .setInputData(new Data.Builder().putBoolean(RUN, true).build())
            .setConstraints(b.build())
            .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
            .build();
        WorkManager.getInstance(c).enqueueUniqueWork(WORK + "-run", ExistingWorkPolicy.KEEP, req);
    }
}
