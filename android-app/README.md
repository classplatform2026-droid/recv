# ScreenBridge Native Android Broadcaster (`android-app`)

This is the native Android (Kotlin + Jetpack Compose) companion broadcaster for **ScreenBridge**. Because mobile web browsers (including Android Chrome) do not implement `navigator.mediaDevices.getDisplayMedia()`, this native Android project uses Android's official `MediaProjection` API inside a Foreground Service and streams the phone screen directly to your deployed **ScreenBridge Web Dashboard** via WebRTC and Socket.IO.

## How to Build the APK

### Option A: Using Android Studio (Recommended)
1. Install **Android Studio** (Ladybug or newer) with **Android SDK 35** (`compileSdk = 35`, `minSdk = 26`).
2. Open the `/android-app` folder in Android Studio (**File → Open → select `android-app/`**).
3. Wait for Gradle Sync to download dependencies (`stream-webrtc-android`, `socket.io-client`, CameraX, ML Kit).
4. Connect your Android phone via USB (with **USB Debugging** enabled) and click **Run ▶**, or go to **Build → Build Bundle(s) / APK(s) → Build APK(s)** to generate `app-debug.apk`.

### Option B: Command Line (with Android SDK & Gradle installed)
```bash
cd android-app
gradle assembleDebug
```
The APK will be generated at:
`android-app/app/build/outputs/apk/debug/app-debug.apk`

---

## How to Use
1. Open your deployed **ScreenBridge PC Dashboard** (e.g., your Render HTTPS URL) in a desktop browser and click **Connect** to show the QR code.
2. Open the **ScreenBridge** Android app on your phone and tap **Scan QR Code** (or paste the pairing URL).
3. Choose Audio / Resolution / FPS settings and tap **Start Live Screen**.
4. Approve Android's **"Start recording or casting?"** system permission dialog.
5. Your Android phone screen will stream live to the PC Dashboard. Tap **Stop Live** (in the app, in the Android notification bar, or on the PC Dashboard) to stop immediately.
