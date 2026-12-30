# OMNIVEX iOS Companion Starter

This Swift helper connects an iPhone or iPad you own (or have explicit permission to monitor) to your OMNIVEX deployment over HTTPS.

## Requirements
- Xcode 16+, Swift 5.9+, iOS 16+
- Add the following usage description to `Info.plist`:
```xml
<key>NSLocationWhenInUseUsageDescription</key>
<string>OMNIVEX shares your location only while you explicitly enable device sharing.</string>
```

## Setup Flow
1. Enroll your device inside **OMNIVEX → Command Suite → Register Device**.
2. Save the one-time `omx_dev_...` token with `manager.saveDeviceToken(token)` (stored in the iOS Keychain).
3. Call `manager.start()` after the user taps **Start Sharing** in your app.
4. On HTTP `401`, updates stop automatically (meaning sharing was paused or the token was revoked in OMNIVEX).
