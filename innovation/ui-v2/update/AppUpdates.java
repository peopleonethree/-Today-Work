package com.todaytodo.app;

import android.app.DownloadManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

public final class AppUpdates {
    private static final String RECORD = "release";
    private static final String DOWNLOAD_ID = "download";
    private static final String FILE = "file";
    private static final String VERIFIED = "verified";
    private static final ExecutorService WORK = Executors.newSingleThreadExecutor();
    private static final AtomicBoolean BUSY = new AtomicBoolean();
    private static volatile String view = "{}";

    private AppUpdates() {}

    public static String run(Context context, String action) {
        Context app = context.getApplicationContext();
        if ("check".equals(action) || "download".equals(action)) {
            WORK.execute(() -> safelyUpdate(app, action));
        } else if ("status".equals(action) && BUSY.compareAndSet(false, true)) {
            WORK.execute(() -> {
                try {
                    safelyUpdate(app, action);
                } finally {
                    BUSY.set(false);
                }
            });
        }
        return view;
    }

    private static void safelyUpdate(Context context, String action) {
        try {
            update(context, action);
        } catch (Exception error) {
            show("error", message(error), 0, 0);
        }
    }

    public static String current(Context context) {
        try {
            return context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionName;
        } catch (Exception error) {
            return "";
        }
    }

    private static void update(Context context, String action) throws Exception {
        SharedPreferences state = context.getSharedPreferences("app_updates", Context.MODE_PRIVATE);
        DownloadManager manager = (DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE);
        if (manager == null) throw new IOException("系统下载服务不可用");
        long id = state.getLong(DOWNLOAD_ID, 0);
        if (id != 0 && (!state.getBoolean(VERIFIED, false) || "status".equals(action))) {
            refresh(manager, state, id);
            return;
        }
        if ("status".equals(action)) return;

        if ("check".equals(action)) {
            show("checking", "正在检查 GitHub 正式版…", 0, 0);
            JSONObject response = fetch();
            ReleaseInfo release = ReleaseInfo.parse(response);
            if (!ReleaseInfo.newer(release.tag, current(context))) {
                resetDownload(state);
                state.edit().remove(RECORD).apply();
                show("current", "已是最新正式版（" + release.tag + "）", 0, 0);
                return;
            }
            if (id != 0 && response.getString("tag_name").equals(
                    new JSONObject(state.getString(RECORD, "{}")).optString("tag_name"))) {
                refresh(manager, state, id);
                return;
            }
            state.edit().putString(RECORD, response.toString()).remove(DOWNLOAD_ID).remove(VERIFIED).apply();
            show("available", "发现新版 " + release.tag, 0, release.size);
            return;
        }

        ReleaseInfo release = readRelease(state);
        if (!ReleaseInfo.newer(release.tag, current(context))) return;
        if (id != 0) {
            refresh(manager, state, id);
            return;
        }
        String filename = release.name.substring(0, release.name.length() - 4)
                + "-" + System.currentTimeMillis() + ".apk";
        DownloadManager.Request request = new DownloadManager.Request(Uri.parse(release.downloadUrl()))
                .setTitle(release.name)
                .setMimeType("application/vnd.android.package-archive")
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, filename);
        long download = manager.enqueue(request);
        state.edit().putLong(DOWNLOAD_ID, download).putString(FILE, filename).remove(VERIFIED).apply();
        show("downloading", "已提交到系统下载", 0, release.size);
    }

    private static void refresh(DownloadManager manager, SharedPreferences state, long id) throws Exception {
        ReleaseInfo release = readRelease(state);
        int status;
        int reason;
        long bytes;
        try (Cursor item = manager.query(new DownloadManager.Query().setFilterById(id))) {
            if (item == null || !item.moveToFirst()) {
                resetDownload(state);
                show("retry", "找不到已下载的文件，可以重新下载", 0, release.size);
                return;
            }
            status = item.getInt(item.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
            reason = item.getInt(item.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON));
            bytes = item.getLong(item.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
        }
        if (status == DownloadManager.STATUS_FAILED) {
            manager.remove(id);
            resetDownload(state);
            show("retry", "下载失败（" + reason + "），可以重试", 0, release.size);
        } else if (status == DownloadManager.STATUS_SUCCESSFUL) {
            if (!state.getBoolean(VERIFIED, false)) {
                show("verifying", "正在核对安装包 SHA-256…", bytes, release.size);
                try {
                    verify(manager, id, release);
                } catch (Exception error) {
                    manager.remove(id);
                    resetDownload(state);
                    show("retry", "安装包校验失败，已移除该文件，可以重新下载", 0, release.size);
                    return;
                }
                state.edit().putBoolean(VERIFIED, true).apply();
            }
            show("complete", "校验通过，已保存到「下载」：" + state.getString(FILE, ""), bytes, release.size);
        } else {
            String label = status == DownloadManager.STATUS_PAUSED ? "下载已暂停，等待网络恢复" : "正在下载 APK";
            show("downloading", label, bytes, release.size);
        }
    }

    private static void resetDownload(SharedPreferences state) {
        state.edit().remove(DOWNLOAD_ID).remove(VERIFIED).remove(FILE).apply();
    }

    private static ReleaseInfo readRelease(SharedPreferences state) throws JSONException {
        return ReleaseInfo.parse(new JSONObject(state.getString(RECORD, "{}")));
    }

    private static void verify(DownloadManager manager, long id, ReleaseInfo release) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        long bytes = 0;
        try (InputStream stream = new ParcelFileDescriptor.AutoCloseInputStream(manager.openDownloadedFile(id))) {
            byte[] buffer = new byte[64 * 1024];
            for (int count; (count = stream.read(buffer)) != -1;) {
                bytes += count;
                digest.update(buffer, 0, count);
            }
        }
        StringBuilder hex = new StringBuilder(64);
        for (byte value : digest.digest()) hex.append(Character.forDigit((value & 255) >>> 4, 16))
                .append(Character.forDigit(value & 15, 16));
        if (bytes != release.size || !release.hash.equals(hex.toString())) {
            throw new IOException("下载内容与发布记录不一致");
        }
    }

    private static JSONObject fetch() throws IOException, JSONException {
        HttpURLConnection request = (HttpURLConnection) new URL(ReleaseInfo.API).openConnection();
        request.setConnectTimeout(12000);
        request.setReadTimeout(15000);
        request.setInstanceFollowRedirects(false);
        request.setRequestProperty("Accept", "application/vnd.github+json");
        request.setRequestProperty("User-Agent", "Ji-Yi-Xia-Android");
        try {
            int status = request.getResponseCode();
            if (status != 200) throw new IOException("GitHub 返回 HTTP " + status);
            try (InputStream stream = request.getInputStream()) {
                ByteArrayOutputStream content = new ByteArrayOutputStream();
                byte[] buffer = new byte[8192];
                for (int count; (count = stream.read(buffer)) != -1;) {
                    if (content.size() + count > 512 * 1024) throw new IOException("发布信息超出长度限制");
                    content.write(buffer, 0, count);
                }
                return new JSONObject(content.toString("UTF-8"));
            }
        } finally {
            request.disconnect();
        }
    }

    private static void show(String phase, String message, long bytes, long size) {
        try {
            view = new JSONObject().put("phase", phase).put("message", message)
                    .put("bytes", bytes).put("size", size).toString();
        } catch (JSONException error) {
            throw new IllegalStateException(error);
        }
    }

    private static String message(Exception error) {
        if (error instanceof JSONException || error.getMessage() != null && error.getMessage().startsWith("GitHub ")) {
            return "检查失败：" + error.getMessage();
        }
        return "操作失败，请检查网络或系统下载设置后重试";
    }
}
