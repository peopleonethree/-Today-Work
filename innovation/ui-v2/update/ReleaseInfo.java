package com.todaytodo.app;

import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONArray;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class ReleaseInfo {
    static final String API = "https://api.github.com/repos/peopleonethree/Ji-Yi-Xia/releases/latest";
    private static final String DOWNLOAD =
            "https://github.com/peopleonethree/Ji-Yi-Xia/releases/download/";
    private static final Pattern TAG = Pattern.compile(
            "v?([0-9]{1,6})\\.([0-9]{1,6})\\.([0-9]{1,6})(?:-ui([0-9]{1,6})(-cover)?)?");

    final String tag;
    final String name;
    final String hash;
    final long size;

    private ReleaseInfo(String tag, String name, String hash, long size) {
        this.tag = tag;
        this.name = name;
        this.hash = hash;
        this.size = size;
    }

    static ReleaseInfo parse(JSONObject release) throws JSONException {
        String tag = release.getString("tag_name");
        version(tag);
        if (!tag.startsWith("v") || release.optBoolean("draft") || release.optBoolean("prerelease")) {
            throw new JSONException("当前发布不是正式版");
        }
        String name = "Ji-Yi-Xia-" + tag + ".apk";
        JSONArray assets = release.getJSONArray("assets");
        for (int i = 0; i < assets.length(); i++) {
            JSONObject asset = assets.getJSONObject(i);
            if (!name.equals(asset.optString("name"))) continue;
            String hash = asset.optString("digest");
            long size = asset.optLong("size");
            if (!"uploaded".equals(asset.optString("state")) || size <= 0
                    || !hash.matches("sha256:[a-f0-9]{64}")
                    || !(DOWNLOAD + tag + "/" + name).equals(asset.optString("browser_download_url"))) {
                throw new JSONException("正式安装包的下载信息不完整");
            }
            return new ReleaseInfo(tag, name, hash.substring(7), size);
        }
        throw new JSONException("最新正式版还没有可下载的 APK");
    }

    String downloadUrl() {
        return DOWNLOAD + tag + "/" + name;
    }

    static boolean newer(String candidate, String current) throws JSONException {
        int[] a = version(candidate);
        int[] b = version(current);
        for (int i = 0; i < a.length; i++) {
            if (a[i] != b[i]) return a[i] > b[i];
        }
        return false;
    }

    private static int[] version(String value) throws JSONException {
        Matcher match = TAG.matcher(value);
        if (!match.matches()) throw new JSONException("无法识别版本号 " + value);
        int[] result = new int[6];
        for (int i = 0; i < 3; i++) result[i] = Integer.parseInt(match.group(i + 1));
        // A plain version is newer than a UI revision of the same release.
        result[3] = match.group(4) == null ? 1 : 0;
        if (match.group(4) != null) result[4] = Integer.parseInt(match.group(4));
        result[5] = match.group(5) == null ? 0 : 1;
        return result;
    }
}
