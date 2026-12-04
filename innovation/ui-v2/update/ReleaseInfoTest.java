package com.todaytodo.app;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public final class ReleaseInfoTest {
    private static final String TAG = "v1.0.68-ui11-cover";
    private static final String NAME = "Ji-Yi-Xia-" + TAG + ".apk";
    private static final String URL = "https://github.com/peopleonethree/Ji-Yi-Xia/releases/download/" + TAG + "/" + NAME;
    private static final String HASH = "bbd31d0e2cc59f4a083146eda16e5a4bf5c511ede693c4d90b70bfc17e5c55f8";

    private static JSONObject asset() throws JSONException {
        return new JSONObject().put("name", NAME).put("size", 596464950).put("digest", "sha256:" + HASH)
                .put("browser_download_url", URL).put("state", "uploaded");
    }

    private static JSONObject release(JSONObject asset) throws JSONException {
        return new JSONObject().put("tag_name", TAG).put("assets", new JSONArray().put(asset));
    }

    private static void reject(JSONObject data) throws Exception {
        try {
            ReleaseInfo.parse(data);
        } catch (JSONException expected) {
            return;
        }
        throw new AssertionError("Accepted invalid release metadata");
    }

    public static void main(String[] ignored) throws Exception {
        ReleaseInfo parsed = ReleaseInfo.parse(release(asset()));
        assert parsed.hash.equals(HASH) && parsed.downloadUrl().equals(URL) && parsed.size == 596464950;
        assert ReleaseInfo.newer(TAG, "1.0.68-ui11");
        assert !ReleaseInfo.newer(TAG, "1.0.68-ui11-cover");
        assert !ReleaseInfo.newer(TAG, "1.0.68-ui12");
        assert ReleaseInfo.newer("v1.0.68-ui10", "1.0.68-ui9");
        assert ReleaseInfo.newer("v1.0.69", TAG);
        reject(release(asset()).put("prerelease", true));
        reject(release(asset()).put("draft", true));
        reject(release(asset().put("digest", "sha256:bad")));
        reject(release(asset().put("size", 0)));
        reject(release(asset().put("browser_download_url", "https://example.com/" + NAME)));
        reject(release(asset().put("name", "other.apk")));
        reject(release(asset().put("state", "new")));
        System.out.println("Release metadata and version checks passed");
    }
}
