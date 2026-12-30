import CoreLocation
import Foundation
import Security
import UIKit

/// Consent-based iOS location reporter for OMNIVEX.
/// Requires NSLocationWhenInUseUsageDescription (and NSLocationAlwaysAndWhenInUseUsageDescription
/// only when the user opts into background updates) in Info.plist.
/// Store the device reporting token in the iOS Keychain — never hardcode credentials.
final class OmnivexLocationManager: NSObject, CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    private let baseURL: URL
    private let keychainAccount = "omnivex.device.token"
    private var lastSentAt: Date = .distantPast
    private var pendingQueue: [Data] = []
    private let maxQueuedFixes = 200
    private var isFlushing = false
    var onStatus: ((String) -> Void)?

    init(baseURL: URL) {
        self.baseURL = baseURL
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyBest
        manager.distanceFilter = 10
        UIDevice.current.isBatteryMonitoringEnabled = true
    }

    func saveDeviceToken(_ token: String) -> Bool {
        guard token.hasPrefix("omx_dev_"), let data = token.data(using: .utf8) else { return false }
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrAccount as String: keychainAccount,
        ]
        SecItemDelete(query as CFDictionary)
        var attrs = query
        attrs[kSecValueData as String] = data
        attrs[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(attrs as CFDictionary, nil) == errSecSuccess
    }

    func clearDeviceToken() {
        stop()
        pendingQueue.removeAll()
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrAccount as String: keychainAccount,
        ]
        SecItemDelete(query as CFDictionary)
    }

    private func loadToken() -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrAccount as String: keychainAccount,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    func start() {
        guard loadToken() != nil else {
            onStatus?("Enroll this device in OMNIVEX and save its token first.")
            return
        }
        manager.requestWhenInUseAuthorization()
        manager.startUpdatingLocation()
    }

    func stop() {
        manager.stopUpdatingLocation()
    }

    private func flushNext(token: String) {
        guard !isFlushing, let body = pendingQueue.first else { return }
        isFlushing = true
        var request = URLRequest(url: baseURL.appendingPathComponent("api/devices/report"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(token, forHTTPHeaderField: "X-Device-Token")
        request.httpBody = body

        URLSession.shared.dataTask(with: request) { [weak self] _, response, error in
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.isFlushing = false
                if let _ = error {
                    self.onStatus?("Offline — buffered \(self.pendingQueue.count) location fix(es) for replay.")
                    return
                }
                let code = (response as? HTTPURLResponse)?.statusCode ?? 0
                if code == 401 {
                    self.pendingQueue.removeAll()
                    self.onStatus?("Sharing paused or token revoked by owner (401).")
                    self.stop()
                } else if (200..<300).contains(code) {
                    if !self.pendingQueue.isEmpty { self.pendingQueue.removeFirst() }
                    if self.pendingQueue.isEmpty {
                        self.onStatus?("All queued location fixes uploaded.")
                    } else {
                        self.flushNext(token: token)
                    }
                } else {
                    self.onStatus?("Queued fix waiting for retry (HTTP \(code))")
                }
            }
        }.resume()
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let loc = locations.last,
              Date().timeIntervalSince(lastSentAt) >= 8,
              let token = loadToken() else { return }
        lastSentAt = Date()

        var payload: [String: Any] = [
            "lat": loc.coordinate.latitude,
            "lng": loc.coordinate.longitude,
            "accuracyM": max(0, loc.horizontalAccuracy),
            "altitudeM": loc.altitude,
            "permissionStatus": manager.authorizationStatus == .authorizedAlways || manager.authorizationStatus == .authorizedWhenInUse ? "granted" : "prompt",
            "source": "ios_native",
            "timestamp": ISO8601DateFormatter().string(from: loc.timestamp),
        ]
        if loc.speed >= 0 { payload["speedMps"] = loc.speed }
        if loc.course >= 0 { payload["headingDeg"] = loc.course }
        let level = UIDevice.current.batteryLevel
        if level >= 0 { payload["batteryPct"] = Int(round(level * 100)) }
        payload["isCharging"] = UIDevice.current.batteryState == .charging || UIDevice.current.batteryState == .full

        if let data = try? JSONSerialization.data(withJSONObject: payload) {
            if pendingQueue.count >= maxQueuedFixes { pendingQueue.removeFirst() }
            pendingQueue.append(data)
            flushNext(token: token)
        }
    }
}
