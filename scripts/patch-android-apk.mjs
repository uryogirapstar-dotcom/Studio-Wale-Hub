import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const androidDir = path.join(rootDir, 'android');

if (!fs.existsSync(androidDir)) {
  console.error('android/ directory not found. Run npx cap add android first.');
  process.exit(1);
}

const pkgJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const appSettingsSrc = fs.readFileSync(path.join(rootDir, 'src/lib/appSettings.ts'), 'utf8');
const capConfig = JSON.parse(fs.readFileSync(path.join(rootDir, 'capacitor.config.json'), 'utf8'));

const codeMatch = appSettingsSrc.match(/APP_VERSION_CODE\s*=\s*(\d+)/);
const versionCode = codeMatch ? codeMatch[1] : '3';
const versionName = pkgJson.version || '1.0.2';
const appId = String(capConfig.appId || 'com.studiowalehub.app').trim();
const pkgPath = appId.split('.').join('/');

// 1. Patch android/app/build.gradle versionCode & versionName
const gradlePath = path.join(androidDir, 'app/build.gradle');
let gradle = fs.readFileSync(gradlePath, 'utf8');
gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${versionCode}`);
gradle = gradle.replace(/versionName\s+"[^"]*"/, `versionName "${versionName}"`);
fs.writeFileSync(gradlePath, gradle);
console.log(`Patched build.gradle -> versionName=${versionName}, versionCode=${versionCode}`);

// 2. Write optional google-services.json if provided via GitHub Secret
const rawGoogleServices = (process.env.GOOGLE_SERVICES_JSON || '').trim();
if (rawGoogleServices) {
  const gsText = rawGoogleServices.startsWith('{')
    ? rawGoogleServices
    : Buffer.from(rawGoogleServices, 'base64').toString('utf8');
  JSON.parse(gsText); // Validate JSON before writing
  fs.writeFileSync(path.join(androidDir, 'app/google-services.json'), gsText, 'utf8');
  console.log('Wrote android/app/google-services.json for FCM push notifications.');
}

// 3. Patch safe-area activity_main.xml & dark status/nav bar styles
const layoutPath = path.join(androidDir, 'app/src/main/res/layout/activity_main.xml');
fs.writeFileSync(
  layoutPath,
  `<?xml version="1.0" encoding="utf-8"?>
<androidx.coordinatorlayout.widget.CoordinatorLayout xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:app="http://schemas.android.com/apk/res-auto"
    xmlns:tools="http://schemas.android.com/tools"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:background="#070917"
    android:fitsSystemWindows="true"
    tools:context=".MainActivity">
    <WebView
        android:layout_width="match_parent"
        android:layout_height="match_parent"
        android:background="#070917" />
</androidx.coordinatorlayout.widget.CoordinatorLayout>
`,
  'utf8',
);

const stylesPath = path.join(androidDir, 'app/src/main/res/values/styles.xml');
fs.writeFileSync(
  stylesPath,
  `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="AppTheme" parent="Theme.AppCompat.Light.DarkActionBar">
        <item name="colorPrimary">@color/colorPrimary</item>
        <item name="colorPrimaryDark">@color/colorPrimaryDark</item>
        <item name="colorAccent">@color/colorAccent</item>
    </style>
    <style name="AppTheme.NoActionBar" parent="Theme.AppCompat.DayNight.NoActionBar">
        <item name="windowActionBar">false</item>
        <item name="windowNoTitle">true</item>
        <item name="android:background">@null</item>
        <item name="android:windowBackground">#070917</item>
        <item name="android:statusBarColor">#070917</item>
        <item name="android:navigationBarColor">#070917</item>
        <item name="android:windowLightStatusBar">false</item>
    </style>
    <style name="AppTheme.NoActionBarLaunch" parent="Theme.SplashScreen">
        <item name="android:background">@drawable/splash</item>
    </style>
</resources>
`,
  'utf8',
);

const stylesV35Dir = path.join(androidDir, 'app/src/main/res/values-v35');
fs.mkdirSync(stylesV35Dir, { recursive: true });
fs.writeFileSync(
  path.join(stylesV35Dir, 'styles.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="AppTheme.NoActionBar" parent="Theme.AppCompat.DayNight.NoActionBar">
        <item name="windowActionBar">false</item>
        <item name="windowNoTitle">true</item>
        <item name="android:background">@null</item>
        <item name="android:windowBackground">#070917</item>
        <item name="android:statusBarColor">#070917</item>
        <item name="android:navigationBarColor">#070917</item>
        <item name="android:windowLightStatusBar">false</item>
        <item name="android:windowLightNavigationBar">false</item>
        <item name="android:windowOptOutEdgeToEdgeEnforcement">true</item>
    </style>
</resources>
`,
  'utf8',
);

// 4. Patch AndroidManifest.xml with notification, boot, job scheduler, and dataSync foreground service entries
const manifestPath = path.join(androidDir, 'app/src/main/AndroidManifest.xml');
let manifest = fs.readFileSync(manifestPath, 'utf8');

const requiredPermissions = [
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.RECEIVE_BOOT_COMPLETED',
  'android.permission.WAKE_LOCK',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_DATA_SYNC',
];
for (const perm of requiredPermissions) {
  if (!manifest.includes(perm)) {
    manifest = manifest.replace(
      '</manifest>',
      `    <uses-permission android:name="${perm}" />\n</manifest>`,
    );
  }
}

const serviceDeclarations = `
        <service
            android:name=".OrderSyncJobService"
            android:permission="android.permission.BIND_JOB_SERVICE"
            android:exported="true" />
        <service
            android:name=".OrderMonitorService"
            android:foregroundServiceType="dataSync"
            android:exported="false" />
        <receiver
            android:name=".BootReceiver"
            android:enabled="true"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
            </intent-filter>
        </receiver>
`;

if (!manifest.includes('OrderSyncJobService')) {
  manifest = manifest.replace('</application>', `${serviceDeclarations}    </application>`);
}
if (!manifest.includes('android.intent.action.TTS_SERVICE')) {
  manifest = manifest.replace(
    '</manifest>',
    `    <queries>\n        <intent>\n            <action android:name="android.intent.action.TTS_SERVICE" />\n        </intent>\n    </queries>\n</manifest>`,
  );
}
fs.writeFileSync(manifestPath, manifest, 'utf8');

// 5. Write native Java classes for Closed-APK Order Notifications
const javaDir = path.join(androidDir, 'app/src/main/java', pkgPath);
fs.mkdirSync(javaDir, { recursive: true });

fs.writeFileSync(
  path.join(javaDir, 'OrderPoller.java'),
  `package ${appId};

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

public final class OrderPoller {
    public static final String PREFS_NAME = "SwhOrderMonitorPrefs";
    public static final String KEY_MODE = "mode";
    public static final String KEY_GUEST_ID = "guestId";
    public static final String KEY_SUPA_URL = "supabaseUrl";
    public static final String KEY_SUPA_KEY = "supabaseAnonKey";
    public static final String KEY_ENABLED = "enabled";
    public static final String KEY_VOICE_ENABLED = "voiceEnabled";
    public static final String KEY_VOICE_LANG = "voiceLang";
    private static final String KEY_ADMIN_SEEDED = "admin_seeded";
    private static final String KEY_ADMIN_SEEN_IDS = "admin_seen_ids";
    private static final String KEY_ADMIN_PAY_SEEDED = "admin_pay_seeded";
    private static final String KEY_ADMIN_PAY_SEEN_IDS = "admin_pay_seen_ids";
    private static final String KEY_CLIENT_MAP_PREFIX = "client_status_map_";

    public static final String ADMIN_CHANNEL_ID = "swh_orders_admin";
    public static final String CLIENT_CHANNEL_ID = "swh_orders_client";
    public static final String MONITOR_CHANNEL_ID = "swh_bg_monitor";
    public static final int JOB_ID = 4721;

    private OrderPoller() {}

    public static void ensureChannels(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        NotificationChannel adminCh = new NotificationChannel(
            ADMIN_CHANNEL_ID,
            "New Order Alerts (Admin)",
            NotificationManager.IMPORTANCE_HIGH
        );
        adminCh.setDescription("Instant alert whenever a customer places a new order");
        adminCh.enableVibration(true);
        nm.createNotificationChannel(adminCh);

        NotificationChannel clientCh = new NotificationChannel(
            CLIENT_CHANNEL_ID,
            "Order Status Updates",
            NotificationManager.IMPORTANCE_HIGH
        );
        clientCh.setDescription("Alerts when your order is Pending, Completed, or Refunded");
        clientCh.enableVibration(true);
        nm.createNotificationChannel(clientCh);

        NotificationChannel monitorCh = new NotificationChannel(
            MONITOR_CHANNEL_ID,
            "Live Order Monitor",
            NotificationManager.IMPORTANCE_LOW
        );
        monitorCh.setDescription("Keeps background order notifications active");
        monitorCh.setShowBadge(false);
        nm.createNotificationChannel(monitorCh);
    }

    public static boolean hasNotificationPermission(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true;
        return ctx.checkSelfPermission("android.permission.POST_NOTIFICATIONS")
            == PackageManager.PERMISSION_GRANTED;
    }

    public static void schedulePeriodicJob(Context ctx) {
        try {
            JobScheduler scheduler = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
            if (scheduler == null) return;
            ComponentName component = new ComponentName(ctx, OrderSyncJobService.class);
            JobInfo info = new JobInfo.Builder(JOB_ID, component)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(15 * 60 * 1000L)
                .setPersisted(true)
                .build();
            scheduler.schedule(info);
        } catch (Throwable ignored) {}
    }

    public static void cancelPeriodicJob(Context ctx) {
        try {
            JobScheduler scheduler = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
            if (scheduler != null) scheduler.cancel(JOB_ID);
        } catch (Throwable ignored) {}
    }

    public static void pollOnce(Context ctx) {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        if (!prefs.getBoolean(KEY_ENABLED, false)) return;

        String mode = prefs.getString(KEY_MODE, "client");
        String guestId = prefs.getString(KEY_GUEST_ID, "");
        String supaUrl = prefs.getString(KEY_SUPA_URL, "");
        String supaKey = prefs.getString(KEY_SUPA_KEY, "");
        if (supaUrl.isEmpty() || supaKey.isEmpty()) return;

        ensureChannels(ctx);

        try {
            String endpoint;
            if ("admin".equals(mode)) {
                endpoint = supaUrl
                    + "/rest/v1/admin_orders?select=id,guest_id,service_name,quantity,total_amount,status,created_at&order=created_at.desc&limit=35";
            } else {
                if (guestId.isEmpty()) return;
                endpoint = supaUrl
                    + "/rest/v1/admin_orders?select=id,guest_id,service_name,total_amount,refunded_amount,status,updated_at&guest_id=eq."
                    + URLEncoder.encode(guestId, "UTF-8")
                    + "&order=created_at.desc&limit=35";
            }

            URL url = new URL(endpoint);
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(10000);
            conn.setRequestProperty("apikey", supaKey);
            conn.setRequestProperty("Authorization", "Bearer " + supaKey);
            conn.setRequestProperty("Accept", "application/json");

            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) {
                conn.disconnect();
                return;
            }

            BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream()));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) {
                sb.append(line);
            }
            reader.close();
            conn.disconnect();

            JSONArray rows = new JSONArray(sb.toString());
            if ("admin".equals(mode)) {
                handleAdminRows(ctx, prefs, rows);
                pollAdminPayments(ctx, prefs, supaUrl, supaKey);
            } else {
                handleClientRows(ctx, prefs, guestId, rows);
            }
        } catch (Throwable ignored) {}
    }

    private static String formatSpeechAmount(double amount) {
        double rounded = Math.round(amount * 100.0) / 100.0;
        if (Math.abs(rounded - Math.rint(rounded)) < 0.001) {
            return String.format(Locale.US, "%d", (long) Math.rint(rounded));
        }
        return String.format(Locale.US, "%.2f", rounded);
    }

    private static void speakIfBackgroundAdmin(Context ctx, SharedPreferences prefs, String hindiText, String englishText) {
        try {
            if (MainActivity.isAppInForeground) return;
            if (!prefs.getBoolean(KEY_VOICE_ENABLED, true)) return;
            String lang = prefs.getString(KEY_VOICE_LANG, "hi-IN");
            String msg = "en-IN".equalsIgnoreCase(lang) ? englishText : hindiText;
            SoundboxSpeaker.speak(ctx, msg, lang, null);
        } catch (Throwable ignored) {}
    }

    private static void pollAdminPayments(Context ctx, SharedPreferences prefs, String supaUrl, String supaKey) {
        try {
            String endpoint = supaUrl
                + "/rest/v1/admin_payments?select=id,guest_id,amount,status,utr_reference,source,created_at&order=created_at.desc&limit=35";
            URL url = new URL(endpoint);
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(10000);
            conn.setRequestProperty("apikey", supaKey);
            conn.setRequestProperty("Authorization", "Bearer " + supaKey);
            conn.setRequestProperty("Accept", "application/json");

            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) {
                conn.disconnect();
                return;
            }

            BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream()));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) {
                sb.append(line);
            }
            reader.close();
            conn.disconnect();

            JSONArray rows = new JSONArray(sb.toString());
            boolean seeded = prefs.getBoolean(KEY_ADMIN_PAY_SEEDED, false);
            JSONArray storedArr = new JSONArray(prefs.getString(KEY_ADMIN_PAY_SEEN_IDS, "[]"));
            Set<String> seen = new HashSet<>();
            for (int i = 0; i < storedArr.length(); i++) {
                String k = storedArr.optString(i, "");
                if (!k.isEmpty()) seen.add(k);
            }

            if (!seeded) {
                JSONArray nextArr = new JSONArray();
                for (int i = 0; i < rows.length(); i++) {
                    JSONObject row = rows.getJSONObject(i);
                    String id = row.optString("id", "");
                    String status = row.optString("status", "pending").toLowerCase(Locale.US);
                    if (!id.isEmpty()) nextArr.put(id + ":" + status);
                }
                prefs.edit()
                    .putBoolean(KEY_ADMIN_PAY_SEEDED, true)
                    .putString(KEY_ADMIN_PAY_SEEN_IDS, nextArr.toString())
                    .apply();
                return;
            }

            boolean changed = false;
            for (int i = 0; i < rows.length(); i++) {
                JSONObject row = rows.getJSONObject(i);
                String id = row.optString("id", "");
                String status = row.optString("status", "pending").toLowerCase(Locale.US);
                if (id.isEmpty()) continue;
                String key = id + ":" + status;
                if (seen.contains(key)) continue;
                seen.add(key);
                changed = true;

                if (!"approved".equals(status) && !"pending".equals(status)) continue;

                String guestId = row.optString("guest_id", "");
                String ref = row.optString("utr_reference", "");
                String source = row.optString("source", "").toLowerCase(Locale.US);
                // Do not announce unfinished Razorpay checkout links; only speak once actually approved/paid
                if ("pending".equals(status) && ("razorpay_link".equals(source) || ref.startsWith("PLINK_"))) {
                    continue;
                }
                double amount = row.optDouble("amount", 0.0);
                String amtStr = formatSpeechAmount(amount);

                String title = "approved".equals(status)
                    ? String.format(Locale.US, "Payment Received! \\u20B9%.2f", amount)
                    : String.format(Locale.US, "New Payment Request \\u20B9%.2f", amount);
                String body = (guestId.isEmpty() ? "" : guestId + " \\u00B7 ")
                    + (ref.isEmpty() ? status : "Ref " + ref);
                postNotification(ctx, ADMIN_CHANNEL_ID, ("ADMIN-PAY-" + key).hashCode(), title, body);

                String hiMsg = "approved".equals(status)
                    ? "Studio Wale Hub par " + amtStr + " rupaye prapt hue."
                    : "Studio Wale Hub par " + amtStr + " rupaye ki nayi payment aayi hai.";
                String enMsg = "approved".equals(status)
                    ? "Received " + amtStr + " rupees on Studio Wale Hub."
                    : "New payment request of " + amtStr + " rupees received on Studio Wale Hub.";
                speakIfBackgroundAdmin(ctx, prefs, hiMsg, enMsg);
            }

            if (changed) {
                JSONArray nextArr = new JSONArray();
                int count = 0;
                for (String s : seen) {
                    nextArr.put(s);
                    count++;
                    if (count >= 400) break;
                }
                prefs.edit().putString(KEY_ADMIN_PAY_SEEN_IDS, nextArr.toString()).apply();
            }
        } catch (Throwable ignored) {}
    }

    private static void handleAdminRows(Context ctx, SharedPreferences prefs, JSONArray rows) {
        try {
            boolean seeded = prefs.getBoolean(KEY_ADMIN_SEEDED, false);
            JSONArray storedArr = new JSONArray(prefs.getString(KEY_ADMIN_SEEN_IDS, "[]"));
            Set<String> seen = new HashSet<>();
            for (int i = 0; i < storedArr.length(); i++) {
                String id = storedArr.optString(i, "");
                if (!id.isEmpty()) seen.add(id);
            }

            if (!seeded) {
                JSONArray nextArr = new JSONArray();
                for (int i = 0; i < rows.length(); i++) {
                    String id = rows.getJSONObject(i).optString("id", "");
                    if (!id.isEmpty()) nextArr.put(id);
                }
                prefs.edit()
                    .putBoolean(KEY_ADMIN_SEEDED, true)
                    .putString(KEY_ADMIN_SEEN_IDS, nextArr.toString())
                    .apply();
                return;
            }

            boolean changed = false;
            for (int i = 0; i < rows.length(); i++) {
                JSONObject row = rows.getJSONObject(i);
                String id = row.optString("id", "");
                if (id.isEmpty() || seen.contains(id)) continue;
                seen.add(id);
                changed = true;

                String serviceName = row.optString("service_name", "New Service");
                String guestId = row.optString("guest_id", "");
                int qty = row.optInt("quantity", 1);
                double amount = row.optDouble("total_amount", 0.0);

                String title = String.format(Locale.US, "New Order! \\u20B9%.2f", amount);
                String body = serviceName + " \\u00B7 Qty " + qty + (guestId.isEmpty() ? "" : " (" + guestId + ")");
                postNotification(ctx, ADMIN_CHANNEL_ID, ("ADMIN-" + id).hashCode(), title, body);

                String amtStr = formatSpeechAmount(amount);
                speakIfBackgroundAdmin(
                    ctx,
                    prefs,
                    "Studio Wale Hub par " + amtStr + " rupaye ka naya order aaya hai.",
                    "New order of " + amtStr + " rupees received on Studio Wale Hub."
                );
            }

            if (changed) {
                JSONArray nextArr = new JSONArray();
                int count = 0;
                for (String s : seen) {
                    nextArr.put(s);
                    count++;
                    if (count >= 400) break;
                }
                prefs.edit().putString(KEY_ADMIN_SEEN_IDS, nextArr.toString()).apply();
            }
        } catch (Throwable ignored) {}
    }

    private static void handleClientRows(
        Context ctx,
        SharedPreferences prefs,
        String guestId,
        JSONArray rows
    ) {
        try {
            String mapKey = KEY_CLIENT_MAP_PREFIX + guestId;
            String rawMap = prefs.getString(mapKey, "");
            if (rawMap.isEmpty()) {
                JSONObject initial = new JSONObject();
                for (int i = 0; i < rows.length(); i++) {
                    JSONObject row = rows.getJSONObject(i);
                    String id = row.optString("id", "");
                    if (!id.isEmpty()) {
                        initial.put(id, row.optString("status", "pending"));
                    }
                }
                prefs.edit().putString(mapKey, initial.toString()).apply();
                return;
            }

            JSONObject map = new JSONObject(rawMap);
            boolean changed = false;

            for (int i = 0; i < rows.length(); i++) {
                JSONObject row = rows.getJSONObject(i);
                String id = row.optString("id", "");
                String status = row.optString("status", "").toLowerCase(Locale.US);
                if (id.isEmpty() || status.isEmpty()) continue;

                String prevStatus = map.optString(id, "");
                if (status.equals(prevStatus)) continue;

                map.put(id, status);
                changed = true;

                String serviceName = row.optString("service_name", "Order");
                double amount = row.optDouble("total_amount", 0.0);
                double refunded = row.optDouble("refunded_amount", amount);
                if (refunded <= 0.0) refunded = amount;

                String title = null;
                String body = null;
                if ("completed".equals(status)) {
                    title = "Order Completed! \\u00B7 " + serviceName;
                    body = "Order " + id + " successfully Complete ho gaya hai.";
                } else if ("refunded".equals(status)) {
                    title = String.format(Locale.US, "Order Refunded \\u00B7 \\u20B9%.2f", refunded);
                    body = serviceName + " (" + id + ") ka refund wallet me credit ho gaya hai.";
                } else if ("pending".equals(status)) {
                    title = "Order Pending \\u00B7 " + serviceName;
                    body = String.format(Locale.US, "Order %s (\\u20B9%.2f) abhi Pending queue me hai.", id, amount);
                } else if ("in_progress".equals(status)) {
                    title = "Order In Progress \\u00B7 " + serviceName;
                    body = "Order " + id + " ab process ho raha hai.";
                } else if ("cancelled".equals(status)) {
                    title = "Order Cancelled \\u00B7 " + serviceName;
                    body = "Order " + id + " cancel ho gaya hai.";
                }

                if (title != null && body != null) {
                    postNotification(ctx, CLIENT_CHANNEL_ID, ("ORD-" + id + "-" + status).hashCode(), title, body);
                }
            }

            if (changed) {
                prefs.edit().putString(mapKey, map.toString()).apply();
            }
        } catch (Throwable ignored) {}
    }

    private static void postNotification(
        Context ctx,
        String channelId,
        int notificationId,
        String title,
        String body
    ) {
        if (!hasNotificationPermission(ctx)) return;
        try {
            Intent launchIntent = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
            if (launchIntent == null) {
                launchIntent = new Intent(ctx, MainActivity.class);
            }
            launchIntent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                flags |= PendingIntent.FLAG_IMMUTABLE;
            }
            PendingIntent pi = PendingIntent.getActivity(ctx, Math.abs(notificationId), launchIntent, flags);

            NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, channelId)
                .setSmallIcon(ctx.getApplicationInfo().icon)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setDefaults(NotificationCompat.DEFAULT_ALL)
                .setAutoCancel(true)
                .setContentIntent(pi);

            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.notify(Math.abs(notificationId), builder.build());
            }
        } catch (SecurityException ignored) {
        } catch (Throwable ignored) {}
    }
}
`,
  'utf8',
);

fs.writeFileSync(
  path.join(javaDir, 'OrderSyncJobService.java'),
  `package ${appId};

import android.app.job.JobParameters;
import android.app.job.JobService;

public class OrderSyncJobService extends JobService {
    @Override
    public boolean onStartJob(final JobParameters params) {
        new Thread(() -> {
            try {
                OrderPoller.pollOnce(getApplicationContext());
            } finally {
                jobFinished(params, false);
            }
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return true;
    }
}
`,
  'utf8',
);

fs.writeFileSync(
  path.join(javaDir, 'OrderMonitorService.java'),
  `package ${appId};

import android.app.Notification;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import androidx.core.app.NotificationCompat;

public class OrderMonitorService extends Service {
    private static final int FG_NOTIFICATION_ID = 9001;
    private static final long POLL_INTERVAL_MS = 12000L;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private boolean running = false;

    private final Runnable pollTask = new Runnable() {
        @Override
        public void run() {
            if (!running) return;
            new Thread(() -> OrderPoller.pollOnce(getApplicationContext())).start();
            handler.postDelayed(this, POLL_INTERVAL_MS);
        }
    };

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        SharedPreferences prefs = getSharedPreferences(OrderPoller.PREFS_NAME, Context.MODE_PRIVATE);
        if (!prefs.getBoolean(OrderPoller.KEY_ENABLED, false)) {
            stopSelf();
            return START_NOT_STICKY;
        }

        OrderPoller.ensureChannels(this);

        Intent launchIntent = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (launchIntent == null) launchIntent = new Intent(this, MainActivity.class);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent pi = PendingIntent.getActivity(this, FG_NOTIFICATION_ID, launchIntent, piFlags);

        String mode = prefs.getString(OrderPoller.KEY_MODE, "client");
        if ("admin".equals(mode) && prefs.getBoolean(OrderPoller.KEY_VOICE_ENABLED, true)) {
            SoundboxSpeaker.warmUp(getApplicationContext());
        }
        String subtitle = "admin".equals(mode)
            ? "Listening for new orders & payments with Soundbox voice alerts"
            : "Listening for Pending, Completed & Refund updates";

        Notification notification = new NotificationCompat.Builder(this, OrderPoller.MONITOR_CHANNEL_ID)
            .setSmallIcon(getApplicationInfo().icon)
            .setContentTitle("STUDIO WALE HUB Alerts Active")
            .setContentText(subtitle)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setOngoing(true)
            .setContentIntent(pi)
            .build();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(FG_NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } else {
            startForeground(FG_NOTIFICATION_ID, notification);
        }

        if (!running) {
            running = true;
            handler.post(pollTask);
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        handler.removeCallbacks(pollTask);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
`,
  'utf8',
);

fs.writeFileSync(
  path.join(javaDir, 'BootReceiver.java'),
  `package ${appId};

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null) return;
        SharedPreferences prefs = context.getSharedPreferences(OrderPoller.PREFS_NAME, Context.MODE_PRIVATE);
        if (prefs.getBoolean(OrderPoller.KEY_ENABLED, false)) {
            OrderPoller.schedulePeriodicJob(context.getApplicationContext());
        }
    }
}
`,
  'utf8',
);

fs.writeFileSync(
  path.join(javaDir, 'SoundboxSpeaker.java'),
  `package ${appId};

import android.content.Context;
import android.media.AudioAttributes;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import java.util.Locale;

public final class SoundboxSpeaker {
    public interface Callback {
        void onResult(boolean ok, String reason);
    }

    private static final Handler MAIN_HANDLER = new Handler(Looper.getMainLooper());
    private static TextToSpeech tts;
    private static boolean ttsReady = false;
    private static boolean ttsInitializing = false;
    private static String pendingText = null;
    private static String pendingLang = "hi-IN";
    private static Callback pendingCallback = null;

    private SoundboxSpeaker() {}

    public static void warmUp(Context ctx) {
        if (ctx == null) return;
        final Context appCtx = ctx.getApplicationContext();
        MAIN_HANDLER.post(() -> ensureInitialized(appCtx));
    }

    public static void speak(Context ctx, final String text, final String langTag, final Callback cb) {
        if (ctx == null || text == null || text.trim().isEmpty()) {
            if (cb != null) cb.onResult(false, "Empty speech text.");
            return;
        }
        final Context appCtx = ctx.getApplicationContext();
        final String cleanText = text.trim();
        final String cleanLang = (langTag == null || langTag.trim().isEmpty()) ? "hi-IN" : langTag.trim();

        MAIN_HANDLER.post(() -> {
            if (ttsReady && tts != null) {
                speakNow(cleanText, cleanLang, cb);
                return;
            }
            if (pendingCallback != null) {
                pendingCallback.onResult(false, "Replaced by newer voice alert.");
                pendingCallback = null;
            }
            pendingText = cleanText;
            pendingLang = cleanLang;
            pendingCallback = cb;
            ensureInitialized(appCtx);
        });
    }

    private static void ensureInitialized(Context appCtx) {
        if (ttsReady && tts != null) return;
        if (ttsInitializing) return;
        ttsInitializing = true;

        try {
            tts = new TextToSpeech(appCtx, status -> MAIN_HANDLER.post(() -> {
                ttsInitializing = false;
                if (status == TextToSpeech.SUCCESS && tts != null) {
                    ttsReady = true;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                        AudioAttributes attrs = new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build();
                        tts.setAudioAttributes(attrs);
                    }
                    if (pendingText != null) {
                        String t = pendingText;
                        String l = pendingLang;
                        Callback c = pendingCallback;
                        pendingText = null;
                        pendingCallback = null;
                        speakNow(t, l, c);
                    }
                } else {
                    ttsReady = false;
                    Callback c = pendingCallback;
                    pendingText = null;
                    pendingCallback = null;
                    if (c != null) {
                        c.onResult(false, "Android Text-to-Speech engine unavailable. Phone Settings me Google Speech Services enable karein.");
                    }
                }
            }));
        } catch (Throwable ex) {
            ttsInitializing = false;
            ttsReady = false;
            Callback c = pendingCallback;
            pendingText = null;
            pendingCallback = null;
            if (c != null) {
                c.onResult(false, "TTS init failed: " + ex.getMessage());
            }
        }
    }

    private static void speakNow(String text, String langTag, Callback cb) {
        try {
            Locale requested = Locale.forLanguageTag(langTag);
            int langRes = tts.setLanguage(requested);
            if (langRes == TextToSpeech.LANG_MISSING_DATA || langRes == TextToSpeech.LANG_NOT_SUPPORTED) {
                int inRes = tts.setLanguage(Locale.forLanguageTag("en-IN"));
                if (inRes == TextToSpeech.LANG_MISSING_DATA || inRes == TextToSpeech.LANG_NOT_SUPPORTED) {
                    int usRes = tts.setLanguage(Locale.US);
                    if (usRes == TextToSpeech.LANG_MISSING_DATA || usRes == TextToSpeech.LANG_NOT_SUPPORTED) {
                        tts.setLanguage(Locale.getDefault());
                    }
                }
            }
            tts.setSpeechRate(0.96f);
            tts.setPitch(1.02f);

            int speakRes;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                Bundle params = new Bundle();
                params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 1.0f);
                speakRes = tts.speak(text, TextToSpeech.QUEUE_ADD, params, "swh-voice-" + System.currentTimeMillis());
            } else {
                speakRes = tts.speak(text, TextToSpeech.QUEUE_ADD, null);
            }

            if (cb != null) {
                cb.onResult(
                    speakRes == TextToSpeech.SUCCESS,
                    speakRes == TextToSpeech.SUCCESS ? "" : "Android TTS could not play audio."
                );
            }
        } catch (Throwable ex) {
            if (cb != null) cb.onResult(false, "Speech failed: " + ex.getMessage());
        }
    }
}
`,
  'utf8',
);

fs.writeFileSync(
  path.join(javaDir, 'SwhOrderMonitorPlugin.java'),
  `package ${appId};

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "SwhOrderMonitor")
public class SwhOrderMonitorPlugin extends Plugin {
    @PluginMethod
    public void configure(PluginCall call) {
        Context ctx = getContext();
        String mode = call.getString("mode", "client");
        String guestId = call.getString("guestId", "");
        String supabaseUrl = call.getString("supabaseUrl", "");
        String supabaseAnonKey = call.getString("supabaseAnonKey", "");
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));

        SharedPreferences prefs = ctx.getSharedPreferences(OrderPoller.PREFS_NAME, Context.MODE_PRIVATE);
        SharedPreferences.Editor editor = prefs.edit()
            .putString(OrderPoller.KEY_MODE, mode)
            .putString(OrderPoller.KEY_GUEST_ID, guestId)
            .putString(OrderPoller.KEY_SUPA_URL, supabaseUrl)
            .putString(OrderPoller.KEY_SUPA_KEY, supabaseAnonKey)
            .putBoolean(OrderPoller.KEY_ENABLED, enabled);

        if (call.hasOption("voiceEnabled")) {
            editor.putBoolean(OrderPoller.KEY_VOICE_ENABLED, Boolean.TRUE.equals(call.getBoolean("voiceEnabled", true)));
        }
        if (call.hasOption("voiceLang")) {
            editor.putString(OrderPoller.KEY_VOICE_LANG, call.getString("voiceLang", "hi-IN"));
        }
        editor.apply();

        if (enabled) {
            OrderPoller.ensureChannels(ctx);
            OrderPoller.schedulePeriodicJob(ctx);
            if ("admin".equals(mode)) {
                SoundboxSpeaker.warmUp(ctx);
            }
        } else {
            OrderPoller.cancelPeriodicJob(ctx);
        }
        call.resolve();
    }

    @PluginMethod
    public void setVoicePrefs(PluginCall call) {
        Context ctx = getContext();
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        String lang = call.getString("lang", "hi-IN");
        SharedPreferences prefs = ctx.getSharedPreferences(OrderPoller.PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit()
            .putBoolean(OrderPoller.KEY_VOICE_ENABLED, enabled)
            .putString(OrderPoller.KEY_VOICE_LANG, lang)
            .apply();
        if (enabled) {
            SoundboxSpeaker.warmUp(ctx);
        }
        call.resolve();
    }

    @PluginMethod
    public void startBackgroundMonitor(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(OrderPoller.PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putBoolean(OrderPoller.KEY_ENABLED, true).apply();
        OrderPoller.ensureChannels(ctx);
        OrderPoller.schedulePeriodicJob(ctx);

        boolean started = false;
        if (OrderPoller.hasNotificationPermission(ctx)) {
            try {
                Intent svcIntent = new Intent(ctx, OrderMonitorService.class);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    ctx.startForegroundService(svcIntent);
                } else {
                    ctx.startService(svcIntent);
                }
                started = true;
            } catch (Throwable ignored) {}
        }

        JSObject ret = new JSObject();
        ret.put("running", started);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopBackgroundMonitor(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(OrderPoller.PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putBoolean(OrderPoller.KEY_ENABLED, false).apply();
        OrderPoller.cancelPeriodicJob(ctx);
        try {
            ctx.stopService(new Intent(ctx, OrderMonitorService.class));
        } catch (Throwable ignored) {}

        JSObject ret = new JSObject();
        ret.put("running", false);
        call.resolve(ret);
    }

    @PluginMethod
    public void isMonitorRunning(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(OrderPoller.PREFS_NAME, Context.MODE_PRIVATE);
        JSObject ret = new JSObject();
        ret.put("running", prefs.getBoolean(OrderPoller.KEY_ENABLED, false));
        call.resolve(ret);
    }

    @PluginMethod
    public void speak(PluginCall call) {
        String text = call.getString("text", "").trim();
        String lang = call.getString("lang", "hi-IN").trim();
        SoundboxSpeaker.speak(getContext(), text, lang, (ok, reason) -> {
            JSObject ret = new JSObject();
            ret.put("ok", ok);
            if (!ok && reason != null && !reason.isEmpty()) {
                ret.put("reason", reason);
            }
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void launchUpiIntent(PluginCall call) {
        String uriStr = call.getString("uri", "").trim();
        if (uriStr.isEmpty()) {
            call.reject("Missing UPI URI");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(uriStr));
            Intent chooser = Intent.createChooser(intent, "Pay with UPI App");
            startActivityForResult(call, chooser, "handleUpiActivityResult");
        } catch (Throwable ex) {
            JSObject ret = new JSObject();
            ret.put("launched", false);
            ret.put("error", "No UPI app found on this device.");
            call.resolve(ret);
        }
    }

    @ActivityCallback
    private void handleUpiActivityResult(PluginCall call, ActivityResult result) {
        JSObject ret = new JSObject();
        ret.put("launched", true);
        if (result != null) {
            ret.put("resultCode", result.getResultCode());
            Intent data = result.getData();
            if (data != null) {
                String response = data.getStringExtra("response");
                if (response != null) {
                    ret.put("response", response);
                }
                String status = data.getStringExtra("Status");
                if (status != null) {
                    ret.put("status", status);
                }
            }
        }
        call.resolve(ret);
    }
}
`,
  'utf8',
);

fs.writeFileSync(
  path.join(javaDir, 'MainActivity.java'),
  `package ${appId};

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    public static volatile boolean isAppInForeground = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SwhOrderMonitorPlugin.class);
        super.onCreate(savedInstanceState);
    }

    @Override
    public void onResume() {
        super.onResume();
        isAppInForeground = true;
    }

    @Override
    public void onPause() {
        isAppInForeground = false;
        super.onPause();
    }
}
`,
  'utf8',
);

console.log(`Injected Android closed-app notification classes for ${appId} in ${javaDir}`);

// 6. Patch Android launcher icons (Client & Admin logos)
const targetApp = (process.env.TARGET_APP || '').trim().toLowerCase();
const isAdminApp = targetApp === 'admin' || appId.endsWith('.admin');
const iconCandidates = isAdminApp
  ? [
      path.join(rootDir, 'public/admin-pwa-512x512.png'),
      path.join(rootDir, 'public/admin-pwa-192x192.png'),
      path.join(rootDir, 'public/pwa-512x512.png'),
    ]
  : [
      path.join(rootDir, 'public/pwa-512x512.png'),
      path.join(rootDir, 'public/pwa-192x192.png'),
    ];
const iconSource = iconCandidates.find((p) => fs.existsSync(p));

if (!iconSource) {
  console.warn('Warning: No app icon source PNG found in public/. Keeping default Capacitor icon.');
} else {
  const resDir = path.join(androidDir, 'app/src/main/res');
  const findImageMagick = () => {
    for (const cmd of ['magick', 'convert']) {
      try {
        execFileSync(cmd, ['-version'], { stdio: 'ignore' });
        return cmd;
      } catch {
        // try next
      }
    }
    return null;
  };
  const imCmd = findImageMagick();

  const densities = [
    { dir: 'mipmap-mdpi', icon: 48, fg: 108 },
    { dir: 'mipmap-hdpi', icon: 72, fg: 162 },
    { dir: 'mipmap-xhdpi', icon: 96, fg: 216 },
    { dir: 'mipmap-xxhdpi', icon: 144, fg: 324 },
    { dir: 'mipmap-xxxhdpi', icon: 192, fg: 432 },
  ];

  for (const d of densities) {
    const outDir = path.join(resDir, d.dir);
    fs.mkdirSync(outDir, { recursive: true });
    const squareOut = path.join(outDir, 'ic_launcher.png');
    const roundOut = path.join(outDir, 'ic_launcher_round.png');
    const fgOut = path.join(outDir, 'ic_launcher_foreground.png');

    if (imCmd) {
      execFileSync(imCmd, [iconSource, '-resize', `${d.icon}x${d.icon}!`, '-depth', '8', squareOut]);
      const radius = d.icon / 2;
      execFileSync(imCmd, [
        iconSource,
        '-resize',
        `${d.icon}x${d.icon}!`,
        '-alpha',
        'set',
        '(',
        '+clone',
        '-alpha',
        'extract',
        '-fill',
        'black',
        '-draw',
        'color 0,0 reset',
        '-fill',
        'white',
        '-draw',
        `circle ${radius},${radius} ${radius},0`,
        ')',
        '-alpha',
        'off',
        '-compose',
        'CopyOpacity',
        '-composite',
        '-depth',
        '8',
        roundOut,
      ]);
      const fgInner = Math.round(d.fg * 0.72);
      execFileSync(imCmd, [
        '-size',
        `${d.fg}x${d.fg}`,
        'xc:#070917',
        '(',
        iconSource,
        '-resize',
        `${fgInner}x${fgInner}`,
        ')',
        '-gravity',
        'center',
        '-composite',
        '-depth',
        '8',
        fgOut,
      ]);
    } else {
      fs.copyFileSync(iconSource, squareOut);
      fs.copyFileSync(iconSource, roundOut);
      fs.copyFileSync(iconSource, fgOut);
    }
  }

  // Ensure adaptive icon background color matches app theme
  const valuesDir = path.join(resDir, 'values');
  fs.mkdirSync(valuesDir, { recursive: true });
  fs.writeFileSync(
    path.join(valuesDir, 'ic_launcher_background.xml'),
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#070917</color>
</resources>
`,
    'utf8',
  );

  // Point adaptive icons cleanly to our generated mipmap foreground and background color
  const anydpiDir = path.join(resDir, 'mipmap-anydpi-v26');
  fs.mkdirSync(anydpiDir, { recursive: true });
  const adaptiveXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
</adaptive-icon>
`;
  fs.writeFileSync(path.join(anydpiDir, 'ic_launcher.xml'), adaptiveXml, 'utf8');
  fs.writeFileSync(path.join(anydpiDir, 'ic_launcher_round.xml'), adaptiveXml, 'utf8');

  console.log(
    `Patched ${isAdminApp ? 'Admin' : 'Client'} launcher icons from ${path.basename(iconSource)} using ${imCmd || 'direct-copy fallback'}.`,
  );
}

