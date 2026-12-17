package com.tripsplit.app;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.ProgressBar;
import android.widget.Toast;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.net.URLConnection;

/**
 * TripSplit Android shell.
 *
 * <p>A single full-screen WebView pointed at the live TripSplit deployment
 * ({@link ServerConfig#SERVER_URL}). Loading the real site (instead of a
 * bundled copy) means ordinary web updates reach the app automatically, the
 * existing HttpOnly-cookie login works unchanged because the page and the
 * {@code /api} server share one origin, and the PWA service worker behaves
 * exactly as it does in a browser.
 *
 * <p>Shell-only responsibilities: external links leave the app, a friendly
 * retry page shows when the server cannot be reached at first load, system
 * file pickers back {@code <input type="file">} (profile photo), and file
 * downloads (backup JSON, expenses CSV, XLSX/PDF exports are generated as
 * {@code blob:} URLs, which a plain WebView cannot download) are saved to
 * the device Downloads folder through a small injected script + bridge.
 */
public class MainActivity extends Activity {

    private static final int FILE_CHOOSER_REQUEST = 1001;
    private static final String OFFLINE_URL = "file:///android_asset/offline.html";
    private static final String RETRY_PREFIX = "tripsplit://retry";
    private static final String SERVER_HOST = Uri.parse(ServerConfig.SERVER_URL).getHost();

    /**
     * Injected before any page script runs (Android 8.0+). Tracks blobs the
     * page turns into object URLs and, when a download link pointing at one
     * is clicked, hands the bytes to {@link DownloadBridge} instead of
     * letting the WebView silently drop the download. The Blob object itself
     * is retained in the map, so the page revoking the object URL right
     * after {@code click()} cannot lose the data.
     */
    private static final String DOWNLOAD_SHIM =
            "(function(){try{"
            + "if(window.__tripsplitDownloadShim){return;}"
            + "window.__tripsplitDownloadShim=true;"
            + "var blobs={};"
            + "var origCreate=URL.createObjectURL.bind(URL);"
            + "URL.createObjectURL=function(obj){var u=origCreate(obj);try{if(obj instanceof Blob){blobs[u]=obj;}}catch(e){}return u;};"
            + "document.addEventListener('click',function(e){try{"
            + "var t=e.target;var a=(t&&t.closest)?t.closest('a[download]'):null;if(!a){return;}"
            + "var href=a.getAttribute('href')||'';"
            + "if(href.indexOf('blob:')!==0){return;}"
            + "var blob=blobs[href];if(!blob){return;}"
            + "e.preventDefault();e.stopPropagation();"
            + "var name=a.getAttribute('download')||'download';"
            + "var reader=new FileReader();"
            + "reader.onerror=function(){};"
            + "reader.onload=function(){try{var s=String(reader.result||'');var i=s.indexOf(',');"
            + "window.TripSplitAndroid.saveDownload(name,blob.type||'',i>=0?s.slice(i+1):s);}catch(err){}};"
            + "reader.readAsDataURL(blob);"
            + "}catch(err){}},true);"
            + "}catch(e){}})();";

    private WebView webView;
    private FrameLayout root;
    private ProgressBar progressBar;
    private ValueCallback<Uri[]> filePathCallback;
    private boolean serverReached;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#0F172A"));

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setAllowContentAccess(false);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        settings.setSupportZoom(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(webView, true);

        webView.setWebViewClient(new TripSplitWebViewClient());
        webView.setWebChromeClient(new TripSplitWebChromeClient());
        webView.setDownloadListener(new TripSplitDownloadListener());
        webView.addJavascriptInterface(new DownloadBridge(), "TripSplitAndroid");

        // The download shim is injected from onPageStarted/onPageFinished in
        // TripSplitWebViewClient below (WebView.addDocumentStartJavaScript is
        // AndroidX-only, not part of the framework). Exports are generated on
        // user taps, long after page load, so patching URL.createObjectURL at
        // page-start/finish is early enough; the shim guards re-entry.

        progressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progressBar.setVisibility(View.GONE);

        root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#0F172A"));
        root.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        FrameLayout.LayoutParams progressParams = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        root.addView(progressBar, progressParams);
        setContentView(root);

        // Android 15 (targetSdk 35) enforces edge-to-edge: the WebView would
        // otherwise draw under the status bar, so the app header collides with
        // the clock/carrier/battery icons. Reserve that space explicitly (and
        // the bottom navigation bar space) and keep the bar icons light.
        configureSystemBars();

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl(ServerConfig.SERVER_URL);
        }
    }

    @SuppressWarnings("deprecation")
    private void configureSystemBars() {
        // Light icons on our dark header/background: "0" clears both the
        // LIGHT_STATUS_BAR and LIGHT_NAVIGATION_BAR appearance flags.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            getWindow().getInsetsController().setSystemBarsAppearance(
                    0,
                    android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                            | android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS);
        } else {
            getWindow().getDecorView().setSystemUiVisibility(0);
        }

        getWindow().setStatusBarColor(Color.parseColor("#0F172A"));
        getWindow().setNavigationBarColor(Color.parseColor("#0F172A"));

        getWindow().getDecorView().setOnApplyWindowInsetsListener((view, insets) -> {
            int left = insets.getSystemWindowInsetLeft();
            int top = insets.getSystemWindowInsetTop();
            int right = insets.getSystemWindowInsetRight();
            int bottom = insets.getSystemWindowInsetBottom();
            if (root != null) {
                root.setPadding(left, top, right, bottom);
            }
            return insets.consumeSystemWindowInsets();
        });
        // Request a fresh layout pass so the listener receives the insets
        // even when onCreate runs after the window was already attached.
        getWindow().getDecorView().requestApplyInsets();
    }

    @Override
    protected void onPause() {
        if (webView != null) {
            webView.onPause();
        }
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.onResume();
        }
    }

    @Override
    protected void onDestroy() {
        if (filePathCallback != null) {
            filePathCallback.onReceiveValue(null);
            filePathCallback = null;
        }
        if (webView != null) {
            webView.loadUrl("about:blank");
            webView.removeJavascriptInterface("TripSplitAndroid");
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != FILE_CHOOSER_REQUEST) {
            return;
        }
        if (filePathCallback != null) {
            Uri[] results = null;
            try {
                results = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
            } catch (Exception ignored) {
                results = null;
            }
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
        }
    }

    private void showToast(final String message) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                Toast.makeText(MainActivity.this, message, Toast.LENGTH_LONG).show();
            }
        });
    }

    private void showOfflinePage() {
        if (webView == null) {
            return;
        }
        String currentUrl = webView.getUrl();
        if (currentUrl != null && currentUrl.startsWith(OFFLINE_URL)) {
            return;
        }
        webView.loadUrl(OFFLINE_URL);
    }

    private class TripSplitWebViewClient extends WebViewClient {

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return handleNavigation(request.getUrl().toString());
        }

        @Override
        @SuppressWarnings("deprecation")
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            return handleNavigation(url);
        }

        private boolean handleNavigation(String url) {
            if (url.startsWith(RETRY_PREFIX)) {
                serverReached = false;
                if (webView != null) {
                    webView.loadUrl(ServerConfig.SERVER_URL);
                }
                return true;
            }
            Uri uri = Uri.parse(url);
            String scheme = uri.getScheme();
            String host = uri.getHost();
            if (("http".equals(scheme) || "https".equals(scheme)) && SERVER_HOST.equals(host)) {
                return false;
            }
            if ("http".equals(scheme) || "https".equals(scheme)
                    || "mailto".equals(scheme) || "tel".equals(scheme)
                    || "sms".equals(scheme) || "geo".equals(scheme)
                    || "whatsapp".equals(scheme)) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception e) {
                    showToast("No app found to open this link");
                }
                return true;
            }
            return false;
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) {
                onMainFrameError(request.getUrl().toString());
            }
        }

        @Override
        @SuppressWarnings("deprecation")
        public void onReceivedError(WebView view, int errorCode, String description, String failingUrl) {
            onMainFrameError(failingUrl);
        }

        private void onMainFrameError(String failingUrl) {
            if (serverReached) {
                return;
            }
            if (failingUrl != null && failingUrl.startsWith(OFFLINE_URL)) {
                return;
            }
            showOfflinePage();
        }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request,
                                         WebResourceResponse errorResponse) {
            if (request.isForMainFrame() && !serverReached && errorResponse.getStatusCode() >= 500) {
                showOfflinePage();
            }
        }

        @Override
        public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
            super.onPageStarted(view, url, favicon);
            injectDownloadShim(view, url);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            super.onPageFinished(view, url);
            if (SERVER_HOST.equals(Uri.parse(url).getHost())) {
                serverReached = true;
            }
            injectDownloadShim(view, url);
            if (progressBar != null) {
                progressBar.setVisibility(View.GONE);
            }
        }

        private void injectDownloadShim(WebView view, String url) {
            if (!SERVER_HOST.equals(Uri.parse(url).getHost())) {
                return;
            }
            try {
                view.evaluateJavascript(DOWNLOAD_SHIM, null);
            } catch (Exception ignored) {
                // Blob downloads then fall back to no-op on this page.
            }
        }
    }

    private class TripSplitWebChromeClient extends WebChromeClient {

        @Override
        public void onProgressChanged(WebView view, int newProgress) {
            if (progressBar == null) {
                return;
            }
            if (serverReached || newProgress >= 100) {
                progressBar.setVisibility(View.GONE);
            } else {
                progressBar.setVisibility(View.VISIBLE);
                progressBar.setProgress(newProgress);
            }
        }

        @Override
        public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> callback,
                                         FileChooserParams fileChooserParams) {
            if (MainActivity.this.filePathCallback != null) {
                MainActivity.this.filePathCallback.onReceiveValue(null);
            }
            MainActivity.this.filePathCallback = callback;
            Intent intent;
            try {
                intent = fileChooserParams.createIntent();
            } catch (Exception e) {
                MainActivity.this.filePathCallback = null;
                callback.onReceiveValue(null);
                return false;
            }
            try {
                startActivityForResult(intent, FILE_CHOOSER_REQUEST);
            } catch (Exception e) {
                MainActivity.this.filePathCallback = null;
                callback.onReceiveValue(null);
                return false;
            }
            return true;
        }
    }

    /** Handles ordinary http(s) downloads (not blob: URLs — see DownloadBridge). */
    private class TripSplitDownloadListener implements DownloadListener {
        @Override
        public void onDownloadStart(String url, String userAgent, String contentDisposition,
                                    String mimeType, long contentLength) {
            try {
                String fileName = URLUtil.guessFileName(url, contentDisposition, mimeType);
                DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
                if (mimeType != null) {
                    request.setMimeType(mimeType);
                }
                String cookie = CookieManager.getInstance().getCookie(url);
                if (cookie != null && !cookie.isEmpty()) {
                    request.addRequestHeader("Cookie", cookie);
                }
                if (userAgent != null && !userAgent.isEmpty()) {
                    request.addRequestHeader("User-Agent", userAgent);
                }
                request.setTitle(fileName);
                request.setNotificationVisibility(
                        DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName);
                DownloadManager manager =
                        (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
                if (manager != null) {
                    manager.enqueue(request);
                }
                showToast("Downloading " + fileName);
            } catch (Exception e) {
                showToast("Download failed");
            }
        }
    }

    /** Bridge used by the injected download shim for blob: export files. */
    public class DownloadBridge {

        @JavascriptInterface
        public void saveDownload(String fileName, String mimeType, String base64Data) {
            try {
                String safeName = sanitizeFileName(fileName);
                byte[] bytes = Base64.decode(base64Data, Base64.DEFAULT);
                String mime = mimeType;
                if (mime == null || mime.trim().isEmpty()) {
                    mime = URLConnection.guessContentTypeFromName(safeName);
                }
                if (mime == null || mime.trim().isEmpty()) {
                    mime = "application/octet-stream";
                }

                String location;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                    values.put(MediaStore.Downloads.MIME_TYPE, mime);
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                    values.put(MediaStore.Downloads.IS_PENDING, 1);
                    Uri uri = getContentResolver().insert(
                            MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) {
                        throw new IllegalStateException("Could not create the download file");
                    }
                    OutputStream out = getContentResolver().openOutputStream(uri);
                    if (out == null) {
                        throw new IllegalStateException("Could not open the download file");
                    }
                    try {
                        out.write(bytes);
                    } finally {
                        out.close();
                    }
                    values.clear();
                    values.put(MediaStore.Downloads.IS_PENDING, 0);
                    getContentResolver().update(uri, values, null, null);
                    location = "Downloads/" + safeName;
                } else {
                    // Android 7–9: app-specific Downloads folder needs no permission.
                    File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                    if (dir == null) {
                        dir = getFilesDir();
                    }
                    dir.mkdirs();
                    FileOutputStream out = new FileOutputStream(new File(dir, safeName));
                    try {
                        out.write(bytes);
                    } finally {
                        out.close();
                    }
                    location = "Downloads/" + safeName;
                }
                showToast("Downloaded " + safeName + " to " + location);
            } catch (Exception e) {
                showToast("Download failed");
            }
        }

        private String sanitizeFileName(String name) {
            if (name == null || name.trim().isEmpty()) {
                return "download";
            }
            String cleaned = name.replaceAll("[\\\\/:*?\"<>|]", "_").trim();
            if (cleaned.isEmpty() || cleaned.equals(".") || cleaned.equals("..")) {
                return "download";
            }
            return cleaned;
        }
    }
}
