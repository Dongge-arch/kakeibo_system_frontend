package com.homekakeibo.m5;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.ScrollView;
import android.widget.TextView;

/** 2026-12-02 Codex: USB 許可を家計簿に付与し、この画面から JPEG を WebView へ返す。 */
public final class ReceiptScannerActivity extends Activity {
    private static final int EPSON_VENDOR = 0x04b8;
    private static final int GT_S650_PRODUCT = 0x013d;
    private static final String USB_PERMISSION = "com.homekakeibo.m5.USB_SCAN_PERMISSION";
    private static final String CALLBACK_PERMISSION = "com.homekakeibo.m5.permission.USB_SCAN_CALLBACK";

    private UsbManager usb;
    private TextView status;
    private TextView error;
    private RadioGroup resolutions;
    private RadioButton normal;
    private RadioButton detail;
    private Button scan;
    private Button cancel;
    private boolean scanning;
    private boolean requesting;

    private final BroadcastReceiver usbEvents = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            if (USB_PERMISSION.equals(intent.getAction())) {
                requesting = false;
                UsbDevice device = scanner();
                if (device != null && !usb.hasPermission(device)) {
                    error.setText("USB アクセスを許可すると読み取れます。");
                }
            } else if (scanner() == null) {
                requesting = false;
            }
            updateControls();
        }
    };

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        usb = getSystemService(UsbManager.class);
        createScreen();
        IntentFilter devices = new IntentFilter(UsbManager.ACTION_USB_DEVICE_ATTACHED);
        devices.addAction(UsbManager.ACTION_USB_DEVICE_DETACHED);
        registerReceiver(usbEvents, devices);
        registerPermissionCallback();
    }

    @SuppressLint("UnspecifiedRegisterReceiverFlag")
    private void registerPermissionCallback() {
        // 2026-12-02 Codex: API 32 以下では非公開フラグがないため、署名権限で通知元を限定する。
        IntentFilter callback = new IntentFilter(USB_PERMISSION);
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(usbEvents, callback, CALLBACK_PERMISSION, null, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(usbEvents, callback, CALLBACK_PERMISSION, null);
        }
    }

    @Override protected void onResume() {
        super.onResume();
        updateControls();
    }

    @Override protected void onDestroy() {
        unregisterReceiver(usbEvents);
        super.onDestroy();
    }

    private void createScreen() {
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(24), dp(18), dp(24), dp(18));
        scroll.addView(content);
        setContentView(scroll);
        content.addView(label("レシートをスキャン", 25));
        content.addView(label("EPSON GT-S650", 15));
        status = label("", 17);
        content.addView(status);
        content.addView(label("解像度・A4 / カラー", 14));

        resolutions = new RadioGroup(this);
        normal = resolution("標準 200 dpi");
        detail = resolution("高精細 300 dpi");
        resolutions.addView(normal);
        resolutions.addView(detail);
        resolutions.check(getPreferences(MODE_PRIVATE).getInt("receipt-dpi", 200) == 300 ? detail.getId() : normal.getId());
        content.addView(resolutions);

        scan = new Button(this);
        scan.setMinHeight(dp(48));
        scan.setOnClickListener(view -> onScanButton());
        content.addView(scan);
        error = label("", 15);
        error.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        content.addView(error);
        cancel = new Button(this);
        cancel.setText("レシート入力に戻る");
        cancel.setOnClickListener(view -> finish());
        content.addView(cancel);
    }

    private RadioButton resolution(String label) {
        RadioButton button = new RadioButton(this);
        button.setId(View.generateViewId());
        button.setText(label);
        return button;
    }

    private TextView label(String value, int size) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(size);
        view.setPadding(0, dp(5), 0, dp(7));
        return view;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private UsbDevice scanner() {
        if (usb == null) return null;
        for (UsbDevice device : usb.getDeviceList().values()) {
            if (device.getVendorId() == EPSON_VENDOR && device.getProductId() == GT_S650_PRODUCT) return device;
        }
        return null;
    }

    private void updateControls() {
        UsbDevice device = scanner();
        boolean permitted = device != null && usb.hasPermission(device);
        if (scanning) status.setText("スキャン中です。USB ケーブルを抜かないでください。");
        else if (device == null) status.setText("GT-S650 を USB OTG ケーブルで接続してください。");
        else if (permitted) status.setText("GT-S650 接続済み");
        else status.setText("家計簿に USB アクセスを許可してください。");
        scan.setText(device == null || permitted ? "JPEG を読み取る" : "USB アクセスを許可");
        scan.setEnabled(device != null && !scanning && !requesting);
        cancel.setEnabled(!scanning);
        normal.setEnabled(!scanning);
        detail.setEnabled(!scanning);
    }

    private void onScanButton() {
        UsbDevice device = scanner();
        if (device == null || scanning || requesting) {
            updateControls();
            return;
        }
        error.setText("");
        if (!usb.hasPermission(device)) {
            requesting = true;
            Intent result = new Intent(USB_PERMISSION).setPackage(getPackageName());
            // 許可の成否は通知の extras ではなく UsbManager の実際の許可状態で判定する。
            int flags = PendingIntent.FLAG_ONE_SHOT | PendingIntent.FLAG_IMMUTABLE;
            try {
                usb.requestPermission(device, PendingIntent.getBroadcast(this, 0, result, flags));
            } catch (RuntimeException failure) {
                requesting = false;
                error.setText("USB アクセスを確認できません。接続し直してください。");
                Log.w("KakeiboScanner", "USB permission request failed", failure);
            }
            updateControls();
            return;
        }
        int dpi = detail.isChecked() ? 300 : 200;
        getPreferences(MODE_PRIVATE).edit().putInt("receipt-dpi", dpi).apply();
        scanning = true;
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        updateControls();
        Context app = getApplicationContext();
        new Thread(() -> {
            try {
                Uri receipt = ReceiptScanRuntime.scan(app, dpi);
                runOnUiThread(() -> {
                    if (isDestroyed() || isFinishing()) return;
                    setResult(RESULT_OK, new Intent().setDataAndType(receipt, "image/jpeg"));
                    finish();
                });
            } catch (Exception failure) {
                Log.w("KakeiboScanner", "Scan failed", failure);
                runOnUiThread(() -> {
                    if (isDestroyed() || isFinishing()) return;
                    scanning = false;
                    getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    error.setText(failure instanceof ReceiptScanRuntime.ScanException ? failure.getMessage()
                            : "スキャンできませんでした。接続・権限を確認してください。");
                    updateControls();
                });
            }
        }, "kakeibo-receipt-scan").start();
    }

    @Override public void onBackPressed() {
        if (!scanning) super.onBackPressed();
    }
}
