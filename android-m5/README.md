# M5 向け Android 版

Huawei MediaPad M5 で公開済みの Home Kakeibo Web 版を開き、家計簿内で EPSON GT-S650 から画像を取り込みます。

- 家計簿：`com.homekakeibo.m5` 0.2.1。独立版の GT-S650 スキャナー App の起動・更新・署名共有は不要です。
- USB 読取はセットアップ済みの M5 が対象です。 `/system/xbin/su`、`/data/local/tmp/gts650-rootfs` 内の Epson Scan 2 と GT-S650 プラグインを使用します。ドライバーと root 権限は APK に含めません。
- Android SDK 35 と JDK 17。Gradle 8.13 を使用します。

## ビルド（Windows）

`D:\17_smart_scanner` に既存の SDK と Gradle Wrapper がある場合：

```powershell
$env:ANDROID_HOME = 'D:\17_smart_scanner\.tools\android-sdk'
$env:GRADLE_USER_HOME = 'D:\17_smart_scanner\.tools\gradle'
& 'D:\17_smart_scanner\gradlew.bat' -p 'D:\14_home_system\home_kakeibo_frontend_exe\android-m5' assembleDebug
```

出力は `app/build/outputs/apk/debug/app-debug.apk`。更新対象は家計簿 APK のみです。更新前に既存の家計簿 APK をバックアップし、 `apksigner verify --print-certs` で家計簿 APK 同士の署名を比較してください。

## スキャン手順

1. GT-S650 にレシートを載せ、平板へ USB OTG で接続します。独立版と家計簿で同時に読み取らないでください。
2. 家計簿で「AI出費登録」→「スキャン・画像取込」→「スキャナーで読み取る」を選択。初回は家計簿への USB アクセスと、読み取り時に表示される端末の root 許可を確認します。
3. 200 または 300 dpi でカラー JPEG を読み取ります。読み取りが終わると家計簿の画像プレビューに戻ります。「AI 解析」を押すまで画像は送信しません。

スキャン時の SF2 と JPEG は独立版の作業ファイルと分離し、JPEG は非公開の一時 URI で WebView へ渡します。ドライバーが使えない場合も「保存済み画像から選択」が利用できます。AI 解析には公開済みの v2 API と通信が必要です。
