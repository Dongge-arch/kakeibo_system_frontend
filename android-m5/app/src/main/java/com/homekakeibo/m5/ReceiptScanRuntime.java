package com.homekakeibo.m5;

import android.content.Context;
import android.graphics.BitmapFactory;
import android.net.Uri;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

/** 2026-12-02 Codex: M5 に構成済みの Epson Scan 2 でレシート JPEG を作成する。 */
final class ReceiptScanRuntime {
    private static final File SU = new File("/system/xbin/su");
    private static final long MAX_IMAGE_BYTES = 20L * 1024 * 1024;
    private static final long CACHE_TTL = TimeUnit.DAYS.toMillis(1);

    private ReceiptScanRuntime() {}

    static final class ScanException extends IOException {
        ScanException(String message) { super(message); }
    }

    static Uri scan(Context context, int dpi) throws Exception {
        if (dpi != 200 && dpi != 300) throw new IllegalArgumentException("Unsupported resolution");
        if (!SU.isFile()) throw new ScanException("この端末に M5 用のスキャナー実行環境がありません。");
        File scratch = context.getExternalFilesDir("receipt-scan-work");
        if (scratch == null) throw new ScanException("スキャン用の一時領域を開けませんでした。");
        String id = UUID.randomUUID().toString();
        String inside = "/tmp/kakeibo-receipt-" + id;
        File settings = new File(scratch, id + ".SF2");
        File jpeg = new File(scratch, id + ".jpg");
        File log = new File(scratch, id + ".log");
        Process process = null;
        try {
            Files.write(settings.toPath(), settings(context, dpi, inside).getBytes(StandardCharsets.UTF_8));
            Files.createFile(jpeg.toPath());
            process = new ProcessBuilder(SU.getPath(), "-c", command(inside, settings, jpeg))
                    .redirectErrorStream(true).redirectOutput(log).start();
            if (!process.waitFor(180, TimeUnit.SECONDS)) throw new ScanException("スキャンが時間内に完了しませんでした。");
            int exit = process.exitValue();
            if (exit == 20) throw new ScanException("M5 の Epson Scan 2 実行環境が見つかりません。");
            if (exit == 124) throw new ScanException("スキャンが時間内に完了しませんでした。");
            if (exit != 0) throw new ScanException("スキャンに失敗しました（コード " + exit
                    + "）。root の許可、USB 接続、他のスキャンの終了を確認してください。");
            verifyJpeg(jpeg);
            File cache = ReceiptScanProvider.directory(context);
            if (!cache.isDirectory() && !cache.mkdirs()) throw new ScanException("レシート画像を一時保存できません。");
            long cutoff = System.currentTimeMillis() - CACHE_TTL;
            File[] expired = cache.listFiles(file -> file.getName().startsWith("receipt-")
                    && file.lastModified() < cutoff);
            if (expired != null) for (File file : expired) file.delete();
            File target = new File(cache, "receipt-" + id + ".jpg");
            try {
                Files.copy(jpeg.toPath(), target.toPath());
            } catch (IOException error) {
                target.delete();
                throw error;
            }
            return ReceiptScanProvider.uri(context, target);
        } finally {
            if (process != null && process.isAlive()) process.destroy();
            settings.delete();
            jpeg.delete();
            log.delete();
        }
    }

    private static String settings(Context context, int dpi, String inside) throws Exception {
        JSONObject root;
        try (InputStream input = context.getAssets().open("ReceiptScanSettings.SF2");
             ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int count;
            while ((count = input.read(buffer)) != -1) bytes.write(buffer, 0, count);
            root = new JSONObject(new String(bytes.toByteArray(), StandardCharsets.UTF_8));
        }
        JSONObject options = root.getJSONArray("Preset").getJSONObject(0).getJSONArray("0").getJSONObject(0);
        options.getJSONObject("ImageFormat").put("int", 1);
        options.getJSONObject("Resolution").put("int", dpi);
        options.getJSONObject("ScanAreaWidth").put("int", Math.round(1654 * dpi / 200f));
        options.getJSONObject("ScanAreaHeight").put("int", Math.round(2338 * dpi / 200f));
        options.getJSONObject("UserDefinePath").put("string", inside);
        return root.toString();
    }

    private static String command(String inside, File settings, File output) {
        // 独立版と同じドライバーを使うが、SF2 と出力先は呼出しごとに分離する。
        return String.format(Locale.ROOT, """
                set -e
                root=/data/local/tmp/gts650-rootfs
                test -x "$root/usr/bin/epsonscan2" || exit 20
                for p in dev proc sys; do
                  grep -q " $root/$p " /proc/mounts || mount --bind "/$p" "$root/$p"
                done
                inside=%s
                work="$root$inside"
                mkdir -m 700 "$work"
                trap 'rm -f "$work/settings.SF2" "$work/scan.jpg"; rmdir "$work" 2>/dev/null || true' EXIT
                cp %s "$work/settings.SF2"
                timeout 120 chroot "$root" /usr/bin/env PATH=/usr/sbin:/usr/bin:/sbin:/bin HOME=/root QT_QPA_PLATFORM=offscreen /usr/bin/epsonscan2 --scan "$inside/settings.SF2"
                test -s "$work/scan.jpg"
                cp "$work/scan.jpg" %s
                """, quote(inside), quote(settings.getAbsolutePath()), quote(output.getAbsolutePath()));
    }

    private static String quote(String text) {
        return "'" + text.replace("'", "'\"'\"'") + "'";
    }

    private static void verifyJpeg(File jpeg) throws ScanException {
        if (!jpeg.isFile() || jpeg.length() < 1000 || jpeg.length() > MAX_IMAGE_BYTES) {
            throw new ScanException("読み取った画像が空、または 20 MB を超えています。");
        }
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeFile(jpeg.getAbsolutePath(), bounds);
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0 || !"image/jpeg".equals(bounds.outMimeType)) {
            throw new ScanException("読み取ったファイルが有効な JPEG ではありません。");
        }
    }
}
