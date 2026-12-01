# M5 向け Android 版

Huawei MediaPad M5 で、公開済みの Home Kakeibo Web 版を専用の画面で開きます。家計簿 APK にスキャナードライバーや root 権限は含めません。

- 家計簿：`com.homekakeibo.m5`
- スキャナー：`com.smartscanner.gts650` 0.7.0 以降。家計簿 APK と同一の署名が必要です。
- Android SDK 35 と JDK 17。Gradle 8.13 を使用します。

## ビルド（Windows）

`D:\17_smart_scanner` に既存の SDK と Gradle Wrapper がある場合：

```powershell
$env:ANDROID_HOME = 'D:\17_smart_scanner\.tools\android-sdk'
$env:GRADLE_USER_HOME = 'D:\17_smart_scanner\.tools\gradle'
& 'D:\17_smart_scanner\gradlew.bat' -p 'D:\14_home_system\home_kakeibo_frontend_exe\android-m5' assembleDebug
```

出力は `app/build/outputs/apk/debug/app-debug.apk`。スキャナー側は同じ開発環境と同じ署名で別途ビルドします。既存 APK を更新する前に `apksigner verify --print-certs` で署名を確認してください。署名が違う場合は既存アプリを削除せず、保存済み JPEG の手動選択を使用します。

## 実機試験

ADB の認可を完了し、`adb devices -l` で対象が M5 であることを確認してから APK を導入します。USB スキャナーを接続し、家計簿の「AI出費登録」→「スキャン・画像取込」→「スキャナーで読み取る」を選択します。JPEG が戻ったら、AI 解析を押すまで画像は送信されません。画像解析 v2 の AWS バックエンド・Web が公開されていない環境では、新機能を使用できません。
