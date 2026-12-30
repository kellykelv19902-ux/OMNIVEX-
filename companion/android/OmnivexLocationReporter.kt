package com.omnivex.companion

import android.annotation.SuppressLint
import android.content.Context
import android.os.BatteryManager
import android.os.Looper
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.google.android.gms.location.FusedLocationProviderClient
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.time.Instant
import java.util.concurrent.TimeUnit

/**
 * Consent-based Android location reporter for OMNIVEX.
 * Requires explicit runtime ACCESS_FINE_LOCATION permission (and foreground service
 * notification when reporting continuously) before calling [start].
 * Never hardcode device tokens; persist them in EncryptedSharedPreferences.
 */
class OmnivexLocationReporter(
    private val context: Context,
    private val baseUrl: String,
) {
    private val fusedClient: FusedLocationProviderClient =
        LocationServices.getFusedLocationProviderClient(context)

    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .build()

    private val prefs by lazy {
        val masterKey = MasterKey.Builder(context)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        EncryptedSharedPreferences.create(
            context,
            "omnivex_secure_store",
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
    }

    private var callback: LocationCallback? = null
    private val pendingQueue = ArrayDeque<String>()
    private val maxQueuedFixes = 200

    fun saveDeviceToken(token: String) {
        require(token.startsWith("omx_dev_")) { "Invalid OMNIVEX device token format." }
        prefs.edit().putString("device_token", token).apply()
    }

    fun clearDeviceToken() {
        prefs.edit().remove("device_token").apply()
        synchronized(pendingQueue) { pendingQueue.clear() }
        stop()
    }

    private fun enqueuePayload(json: String) {
        synchronized(pendingQueue) {
            if (pendingQueue.size >= maxQueuedFixes) pendingQueue.removeFirst()
            pendingQueue.addLast(json)
        }
    }

    private fun flushQueue(token: String, onStatus: (String) -> Unit) {
        while (true) {
            val next = synchronized(pendingQueue) { pendingQueue.firstOrNull() } ?: return
            val httpReq = Request.Builder()
                .url("${baseUrl.trimEnd('/')}/api/devices/report")
                .addHeader("Content-Type", "application/json")
                .addHeader("X-Device-Token", token)
                .post(next.toRequestBody("application/json".toMediaType()))
                .build()
            try {
                httpClient.newCall(httpReq).execute().use { resp ->
                    if (resp.code == 401) {
                        synchronized(pendingQueue) { pendingQueue.clear() }
                        onStatus("Sharing paused or token revoked by owner (401).")
                        stop()
                        return
                    }
                    if (!resp.isSuccessful) {
                        onStatus("Queued fix waiting for retry (HTTP ${resp.code})")
                        return
                    }
                }
                synchronized(pendingQueue) { if (pendingQueue.isNotEmpty()) pendingQueue.removeFirst() }
            } catch (e: Exception) {
                val count = synchronized(pendingQueue) { pendingQueue.size }
                onStatus("Offline — buffered $count location fix(es) for replay.")
                return
            }
        }
    }

    @SuppressLint("MissingPermission")
    fun start(intervalMs: Long = 15_000L, onStatus: (String) -> Unit = {}) {
        val token = prefs.getString("device_token", null)
        if (token.isNullOrBlank()) {
            onStatus("Enroll this device in OMNIVEX and save its token first.")
            return
        }
        stop()

        val request = LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, intervalMs)
            .setMinUpdateIntervalMillis(8_000L)
            .build()

        val cb = object : LocationCallback() {
            override fun onLocationResult(result: LocationResult) {
                val loc = result.lastLocation ?: return
                val bm = context.getSystemService(Context.BATTERY_SERVICE) as BatteryManager
                val battery = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)

                val payload = JSONObject().apply {
                    put("lat", loc.latitude)
                    put("lng", loc.longitude)
                    put("accuracyM", loc.accuracy)
                    if (loc.hasAltitude()) put("altitudeM", loc.altitude)
                    if (loc.hasSpeed()) put("speedMps", loc.speed)
                    if (loc.hasBearing()) put("headingDeg", loc.bearing)
                    if (battery in 0..100) put("batteryPct", battery)
                    put("isCharging", bm.isCharging)
                    put("permissionStatus", "granted")
                    put("source", "android_native")
                    put("timestamp", Instant.now().toString())
                }

                enqueuePayload(payload.toString())
                Thread {
                    flushQueue(token, onStatus)
                    val remaining = synchronized(pendingQueue) { pendingQueue.size }
                    if (remaining == 0) {
                        onStatus("Reported ${"%.4f".format(loc.latitude)}, ${"%.4f".format(loc.longitude)}")
                    }
                }.start()
            }
        }

        callback = cb
        fusedClient.requestLocationUpdates(request, cb, Looper.getMainLooper())
    }

    fun stop() {
        callback?.let { fusedClient.removeLocationUpdates(it) }
        callback = null
    }
}
