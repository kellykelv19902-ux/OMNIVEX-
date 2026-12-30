# OMNIVEX Android Companion Starter

This Kotlin helper connects an Android device you own (or have explicit permission to monitor) to your OMNIVEX deployment over HTTPS.

## Requirements
- Android Studio (Koala or newer), Kotlin, `minSdk 26`
- Dependencies in `build.gradle.kts`:
  - `com.google.android.gms:play-services-location:21.3.0`
  - `androidx.security:security-crypto:1.1.0-alpha06`
  - `com.squareup.okhttp3:okhttp:4.12.0`

## Required Manifest Permissions
```xml
<uses-permission android:name="android.permission.INTERNET" />
<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />
<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />
<!-- Required only if user opts in to continuous background updates with a visible notification -->
<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE_LOCATION" />
```

## Setup Flow
1. Enroll your device inside **OMNIVEX → Command Suite → Register Device**.
2. Copy the one-time `omx_dev_...` token into `reporter.saveDeviceToken(token)` (stored in `EncryptedSharedPreferences`).
3. Request runtime location permission (`ACCESS_FINE_LOCATION`), display a persistent notification while sharing, and call `reporter.start()`.
4. On HTTP `401`, the reporter stops automatically (meaning sharing was paused or the token was revoked in OMNIVEX).
