package app.weightjournal.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.ActivityNotFoundException;
import android.content.pm.PackageManager;
import android.os.Build;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.List;
import java.time.DateTimeException;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.IOException;

public final class JournalActivity extends Activity {
    private static final String HOST = "journal.invalid";
    private static final String HOME = "https://" + HOST + "/index.html";

    private WebView journal;
    private boolean pageReady;
    private boolean resumed;
    private HealthTiles snapshot;
    private HealthTiles detail;
    private int lastMask = -1;
    private static final String PAST_DATA = "android.permission.health.READ_HEALTH_DATA_HISTORY";
    private static final int HEALTH_REQUEST = 40;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        journal = new WebView(this);
        journal.setBackgroundColor(getColor(R.color.journal_background));
        WebSettings settings = journal.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        journal.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (request.isForMainFrame() && HOME.equals(view.getUrl())) {
                    String url = request.getUrl().toString();
                    if (url.equals("https://" + HOST + "/health-poll")) refreshHealth(false);
                    else if (url.startsWith("https://" + HOST + "/health-history/")) openHistory(request.getUrl());
                    else if (url.equals("https://" + HOST + "/health-idle")) stopHealth();
                    else if (request.hasGesture() && url.equals("https://" + HOST + "/past-access")) openPastAccess();
                    else if (request.hasGesture() && url.equals("https://" + HOST + "/health-access")) openHealthAccess();
                    else if (request.hasGesture() && url.equals("https://" + HOST + "/health-refresh")) refreshHealth(true);
                }
                return true;
            }
            @Override public void onPageFinished(WebView view, String url) {
                pageReady = HOME.equals(url);
                stopHealth();
                notifyHealthLifecycle();
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if ("https".equals(uri.getScheme()) && HOST.equals(uri.getHost())) {
                    String path = uri.getPath();
                    String mime = "/index.html".equals(path) ? "text/html"
                        : "/journal.css".equals(path) ? "text/css"
                        : ("/journal.js".equals(path) || "/garmin.js".equals(path)) ? "application/javascript" : null;
                    if (mime != null) {
                        try {
                            return new WebResourceResponse(mime, "UTF-8", getAssets().open(path.substring(1)));
                        } catch (IOException ignored) { }
                    }
                }
                return new WebResourceResponse("text/plain", "UTF-8", 404, "Not found", null,
                    new ByteArrayInputStream(new byte[0]));
            }
        });
        setContentView(journal);
        journal.loadUrl(HOME);
    }

    @Override protected void onResume() {
        super.onResume();
        resumed = true;
        notifyHealthLifecycle();
    }

    @Override protected void onPause() {
        resumed = false;
        stopHealth();
        notifyHealthLifecycle();
        super.onPause();
    }

    private boolean healthAvailable() {
        return Build.VERSION.SDK_INT >= 34 &&
            getSystemService(android.health.connect.HealthConnectManager.class) != null;
    }

    private void stopHealth() {
        if (detail != null) detail.cancelled = true;
        detail = null;
        if (snapshot != null) snapshot.cancelled = true;
        snapshot = null;
        lastMask = -1;
    }

    private void notifyHealthLifecycle() {
        if (pageReady && HOME.equals(journal.getUrl()))
            journal.evaluateJavascript("window.hueHealthActive(" + resumed + ")",null);
    }

    private void openHistory(Uri uri) {
        List<String> parts = uri.getPathSegments();
        if (!resumed || !pageReady || parts.size() != 5) return;
        String key = parts.get(1), requestId = parts.get(4);
        if (!requestId.matches("[1-9][0-9]{0,9}")) return;
        LocalDate start, end;
        try {
            start = LocalDate.parse(parts.get(2));
            end = LocalDate.parse(parts.get(3));
        } catch (DateTimeException invalid) { return; }
        long length = ChronoUnit.DAYS.between(start,end) + 1;
        if (end.isAfter(LocalDate.now()) || (length != 1 && length != 7 && length != 28 && length != 365 && length != 366)) return;
        stopHealth();
        String callback = "window.hueHealthHistory(" + requestId + ",";
        if (!healthAvailable()) {
            journal.evaluateJavascript(callback + "'unavailable')",null);
            return;
        }
        if (start.isBefore(LocalDate.now().minusDays(29)) && checkSelfPermission(PAST_DATA) != PackageManager.PERMISSION_GRANTED) {
            String limit = pastAccessAvailable() ? "limited" : "limited-unavailable";
            journal.evaluateJavascript(callback + JSONObject.quote(limit) + ")",null);
        }
        detail = new HealthTiles(this,null);
        detail.history(key,start,end,new HealthTiles.HistorySink() {
            @Override public void batch(org.json.JSONArray rows) {
                journal.evaluateJavascript(callback + "'rows'," + rows.toString() + ")",null);
            }
            @Override public void finish(String status) {
                journal.evaluateJavascript(callback + JSONObject.quote(status) + ")",null);
            }
        });
    }

    private void refreshHealth(boolean force) {
        if (!resumed || !pageReady || !HOME.equals(journal.getUrl())) return;
        if (!healthAvailable()) {
            journal.evaluateJavascript("window.hueHealthStart('unavailable')",null);
            return;
        }
        if (detail != null) stopHealth();
        int mask = 0;
        for (int i=0; i<HealthTiles.PERMISSIONS.length; i++) {
            if (checkSelfPermission(HealthTiles.PERMISSIONS[i]) == PackageManager.PERMISSION_GRANTED) mask |= 1 << i;
        }
        if (lastMask != mask) {
            stopHealth();
            lastMask = mask;
            journal.evaluateJavascript("window.hueHealthStart(" + Integer.bitCount(mask) + ")",null);
        }
        if (mask == 0) return;
        if (snapshot == null) snapshot = new HealthTiles(this,new HealthTiles.Sink() {
            @Override public void update(String key,String status,double value) {
                journal.evaluateJavascript("window.hueHealthTile(" + JSONObject.quote(key) + "," +
                    JSONObject.quote(status) + "," + value + ")",null);
            }
            @Override public void refreshed() {
                journal.evaluateJavascript("window.hueHealthRefreshed()",null);
            }
        });
        snapshot.refresh(mask,force);
    }

    @Override public void onRequestPermissionsResult(int requestCode,String[] permissions,int[] results) {
        super.onRequestPermissionsResult(requestCode,permissions,results);
        if (requestCode == HEALTH_REQUEST) notifyHealthLifecycle();
    }

    private boolean pastAccessAvailable() {
        try {
            getPackageManager().getPermissionInfo(PAST_DATA,0);
            return true;
        } catch (PackageManager.NameNotFoundException unavailable) { return false; }
    }

    private void openPastAccess() {
        if (!resumed || !healthAvailable() || detail == null || !pastAccessAvailable()) return;
        if (checkSelfPermission(PAST_DATA) != PackageManager.PERMISSION_GRANTED &&
            !getPreferences(MODE_PRIVATE).getBoolean("pastPrompted",false)) {
            getPreferences(MODE_PRIVATE).edit().putBoolean("pastPrompted",true).apply();
            requestPermissions(new String[]{PAST_DATA},HEALTH_REQUEST);
        } else openHealthSettings();
    }

    private void openHealthAccess() {
        if (!resumed || !healthAvailable()) return;
        List<String> missing = new ArrayList<>();
        for (String permission : HealthTiles.PERMISSIONS) {
            if (checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED) missing.add(permission);
        }
        if (!missing.isEmpty() && !getPreferences(MODE_PRIVATE).getBoolean("healthPrompted",false)) {
            getPreferences(MODE_PRIVATE).edit().putBoolean("healthPrompted",true).apply();
            requestPermissions(missing.toArray(new String[0]),HEALTH_REQUEST);
            return;
        }
        openHealthSettings();
    }

    private void openHealthSettings() {
        try {
            startActivity(new Intent(android.health.connect.HealthConnectManager.ACTION_MANAGE_HEALTH_PERMISSIONS)
                .putExtra(Intent.EXTRA_PACKAGE_NAME,getPackageName()));
        } catch (ActivityNotFoundException | SecurityException failure) {
            new AlertDialog.Builder(this).setMessage("Open Health Connect in Settings, then App permissions and Hue.")
                .setPositiveButton("OK",null).show();
        }
    }

    @Override public void onBackPressed() {
        if (journal.canGoBack()) journal.goBack();
        else super.onBackPressed();
    }
}
