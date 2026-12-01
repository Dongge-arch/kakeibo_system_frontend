package com.homekakeibo.m5;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.util.Arrays;

/** M5で共通の家計簿UIを表示し、読み取り済みファイルのみをWebViewへ渡す。 */
public final class MainActivity extends Activity {
    private static final String HOST = "d2558gy99ur07v.cloudfront.net";
    private static final String HOME = "https://" + HOST + "/";
    private static final String SCANNER = "com.smartscanner.gts650";
    private static final int PICK_IMAGE = 1;
    private static final int SCAN_IMAGE = 2;
    private static final int CAMERA = 3;

    private WebView web;
    private ValueCallback<Uri[]> chooser;
    private PermissionRequest cameraRequest;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        setContentView(web);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setUserAgentString(settings.getUserAgentString() + " HomeKakeiboM5");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (trusted(uri)) return false;
                if (request.isForMainFrame() && ("https".equals(uri.getScheme()) || "http".equals(uri.getScheme()))) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
                    catch (ActivityNotFoundException ignored) { message("ブラウザーを開けませんでした。"); }
                }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> result, FileChooserParams params) {
                if (!trusted(Uri.parse(view.getUrl() == null ? "" : view.getUrl()))) {
                    result.onReceiveValue(null);
                    return true;
                }
                finishPicker(null);
                chooser = result;
                // 2026-12-01 Codex: AI画像の入力欄だけスキャナー選択を追加する。
                boolean receipt = String.join(",", params.getAcceptTypes()).contains("image/webp");
                if (receipt) {
                    new AlertDialog.Builder(MainActivity.this).setTitle("レシート画像")
                        .setItems(new String[]{"スキャナーで読み取る", "保存済み画像から選択"}, (dialog, which) -> {
                            if (which == 0) openScanner();
                            else openPicker();
                        })
                        .setOnCancelListener(dialog -> finishPicker(null)).show();
                } else openPicker();
                return true;
            }

            @Override public void onPermissionRequest(PermissionRequest request) {
                if (!trusted(request.getOrigin()) || !Arrays.asList(request.getResources()).contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) {
                    request.deny();
                    return;
                }
                if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                } else if (cameraRequest == null) {
                    cameraRequest = request;
                    requestPermissions(new String[]{Manifest.permission.CAMERA}, CAMERA);
                } else request.deny();
            }

            @Override public void onPermissionRequestCanceled(PermissionRequest request) {
                if (cameraRequest == request) cameraRequest = null;
            }
        });
        if (state == null || web.restoreState(state) == null) web.loadUrl(HOME);
    }

    private static boolean trusted(Uri uri) {
        return "https".equals(uri.getScheme()) && HOST.equals(uri.getHost()) && (uri.getPort() == -1 || uri.getPort() == 443);
    }

    private void openScanner() {
        Intent scan = new Intent().setClassName(SCANNER, SCANNER + ".ReceiptScanActivity");
        try { startActivityForResult(scan, SCAN_IMAGE); }
        catch (ActivityNotFoundException | SecurityException error) {
            new AlertDialog.Builder(this).setMessage("連携対応のスキャナー App を利用できません。保存済み JPEG を選択できます。")
                .setPositiveButton("画像を選ぶ", (dialog, which) -> openPicker())
                .setNegativeButton("キャンセル", (dialog, which) -> finishPicker(null))
                .setOnCancelListener(dialog -> finishPicker(null)).show();
        }
    }

    private void openPicker() {
        Intent select = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*");
        try { startActivityForResult(select, PICK_IMAGE); }
        catch (ActivityNotFoundException error) {
            message("画像の選択画面を開けませんでした。");
            finishPicker(null);
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != SCAN_IMAGE && request != PICK_IMAGE) return;
        Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
        if (uri != null && !"content".equals(uri.getScheme())) uri = null;
        finishPicker(uri);
    }

    private void finishPicker(Uri uri) {
        ValueCallback<Uri[]> pending = chooser;
        chooser = null;
        if (pending != null) pending.onReceiveValue(uri == null ? null : new Uri[]{uri});
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] result) {
        super.onRequestPermissionsResult(request, permissions, result);
        if (request == CAMERA && cameraRequest != null) {
            PermissionRequest pending = cameraRequest;
            cameraRequest = null;
            if (result.length > 0 && result[0] == PackageManager.PERMISSION_GRANTED) {
                pending.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
            } else pending.deny();
        }
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        web.saveState(state);
        super.onSaveInstanceState(state);
    }

    @Override public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    private void message(String text) {
        Toast.makeText(this, text, Toast.LENGTH_LONG).show();
    }
}
