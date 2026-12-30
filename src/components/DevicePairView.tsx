import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Crosshair,
  Loader2,
  LogOut,
  Play,
  ShieldCheck,
  Smartphone,
  Square,
} from 'lucide-react';
import { redeemDevicePairCode, reportWithDeviceToken } from '../lib/platformApi.ts';

const PAIRED_STORAGE_KEY = 'omnivex_paired_device';

interface PairedDeviceState {
  deviceToken: string;
  deviceName: string;
  deviceUid: string;
}

function loadSavedDevice(): PairedDeviceState | null {
  try {
    const raw = window.localStorage.getItem(PAIRED_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PairedDeviceState>;
    if (
      typeof parsed.deviceToken === 'string' &&
      parsed.deviceToken.startsWith('omx_dev_') &&
      typeof parsed.deviceName === 'string' &&
      typeof parsed.deviceUid === 'string'
    ) {
      return parsed as PairedDeviceState;
    }
    return null;
  } catch {
    return null;
  }
}

export default function DevicePairView({ pairCode }: { pairCode: string }) {
  const isResumeMode = pairCode === 'resume';
  const [paired, setPaired] = useState<PairedDeviceState | null>(() =>
    isResumeMode ? loadSavedDevice() : null,
  );
  const [pairing, setPairing] = useState(false);
  const [consentChecked, setConsentChecked] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [sentCount, setSentCount] = useState(0);
  const [lastFix, setLastFix] = useState<{
    lat: number;
    lng: number;
    accuracyM: number | null;
    at: string;
  } | null>(null);

  const watchIdRef = useRef<number | null>(null);
  const lastSentAtRef = useRef<number>(0);

  const stopSharing = () => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setSharing(false);
  };

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  const handleConfirmPair = async () => {
    if (!consentChecked) {
      setError('Please confirm consent to pair this device and share location voluntarily.');
      return;
    }
    setPairing(true);
    setError(null);
    try {
      const res = await redeemDevicePairCode(pairCode);
      const next: PairedDeviceState = {
        deviceToken: res.deviceToken,
        deviceName: res.deviceName,
        deviceUid: res.deviceUid,
      };
      window.localStorage.setItem(PAIRED_STORAGE_KEY, JSON.stringify(next));
      setPaired(next);
      // Clean pairing code from URL so it cannot be re-shared or replayed from history
      window.history.replaceState({}, '', `${window.location.pathname}?pair=resume`);
      setStatusMsg('Device paired. Tap Start Live Sharing when you are ready.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to pair device.');
    } finally {
      setPairing(false);
    }
  };

  const sendFix = async (pos: GeolocationPosition, source: string) => {
    if (!paired) return;
    const { latitude, longitude, accuracy, altitude, speed, heading } = pos.coords;
    try {
      const result = await reportWithDeviceToken(paired.deviceToken, {
        lat: latitude,
        lng: longitude,
        accuracyM: Number.isFinite(accuracy) ? accuracy : null,
        altitudeM: typeof altitude === 'number' && Number.isFinite(altitude) ? altitude : null,
        speedMps: typeof speed === 'number' && speed >= 0 ? speed : null,
        headingDeg: typeof heading === 'number' && Number.isFinite(heading) ? heading : null,
        permissionStatus: 'granted',
        source,
      });
      setSentCount((n) => n + 1);
      setLastFix({
        lat: latitude,
        lng: longitude,
        accuracyM: Number.isFinite(accuracy) ? accuracy : null,
        at: new Date().toLocaleTimeString(),
      });
      setError(null);
      setStatusMsg(
        result.geofenceTriggered > 0
          ? `Fix received · ${result.geofenceTriggered} geofence alert(s) triggered.`
          : 'Live location updated in OMNIVEX.',
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Report rejected by server.';
      setError(message);
      stopSharing();
    }
  };

  const handleSingleFix = () => {
    if (!navigator.geolocation) {
      setError('Location services are unavailable in this browser.');
      return;
    }
    setError(null);
    setStatusMsg('Requesting GPS fix...');
    navigator.geolocation.getCurrentPosition(
      (pos) => void sendFix(pos, 'web_qr_single'),
      (geoErr) => setError(`Location unavailable: ${geoErr.message}`),
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  };

  const handleToggleLive = () => {
    if (sharing) {
      stopSharing();
      setStatusMsg('Live sharing paused on this device.');
      return;
    }
    if (!navigator.geolocation) {
      setError('Location services are unavailable in this browser.');
      return;
    }
    setError(null);
    setSharing(true);
    setStatusMsg('Waiting for GPS permission and first fix...');
    lastSentAtRef.current = 0;
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const now = Date.now();
        if (now - lastSentAtRef.current < 8_000) return;
        lastSentAtRef.current = now;
        void sendFix(pos, 'web_qr_live');
      },
      (geoErr) => {
        setError(`Location access error: ${geoErr.message}`);
        stopSharing();
      },
      { enableHighAccuracy: true, maximumAge: 5_000, timeout: 15_000 },
    );
  };

  const handleUnpair = () => {
    stopSharing();
    window.localStorage.removeItem(PAIRED_STORAGE_KEY);
    setPaired(null);
    setLastFix(null);
    setSentCount(0);
    setStatusMsg('Device unpaired from this browser.');
  };

  return (
    <div className="earth-space-backdrop flex min-h-screen w-full items-center justify-center p-4 text-slate-100">
      <div className="tn-glass-strong w-full max-w-sm space-y-5 rounded-2xl border border-blue-400/35 p-6 shadow-2xl">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-blue-400/35 bg-blue-600/20 text-blue-300">
            <Smartphone className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-base font-bold text-white">OMNIVEX Device Pairing</h1>
            <p className="text-[11px] text-slate-400">Consent-based GPS uplink</p>
          </div>
        </div>

        {!paired && !isResumeMode && (
          <div className="space-y-4">
            <p className="text-xs text-slate-300">
              Confirm below to pair this phone using your single-use QR code. A fresh private reporting credential will be stored on this device.
            </p>
            <label className="flex items-start gap-2.5 rounded-xl border border-blue-400/20 bg-blue-500/[0.06] p-3 text-xs text-slate-200">
              <input
                type="checkbox"
                checked={consentChecked}
                onChange={(e) => setConsentChecked(e.target.checked)}
                className="mt-0.5 accent-blue-500"
              />
              <span>
                I voluntarily authorize this device to share location updates with my OMNIVEX account. I can pause or revoke sharing anytime.
              </span>
            </label>
            <button
              type="button"
              onClick={() => void handleConfirmPair()}
              disabled={pairing || !consentChecked}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
            >
              {pairing ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
              {pairing ? 'Pairing device...' : 'Confirm & Pair This Device'}
            </button>
          </div>
        )}

        {!paired && isResumeMode && (
          <div className="space-y-3 rounded-xl border border-white/10 bg-slate-900/60 p-4 text-xs text-slate-300">
            <p>No paired device credential is saved on this browser.</p>
            <p className="text-slate-400">
              Open OMNIVEX on desktop, go to <strong>Devices</strong>, and scan a new <strong>Pair Phone (QR)</strong> code.
            </p>
          </div>
        )}

        {paired && (
          <div className="space-y-4">
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs">
              <div className="flex items-center gap-2 font-semibold text-emerald-200">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                <span className="truncate">{paired.deviceName}</span>
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-emerald-300/80">
                {paired.deviceUid} · Updates sent: {sentCount}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={handleToggleLive}
                className={`inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-xs font-semibold text-white ${
                  sharing ? 'bg-rose-600 hover:bg-rose-500' : 'bg-blue-600 hover:bg-blue-500'
                }`}
              >
                {sharing ? (
                  <>
                    <Square className="h-3.5 w-3.5 fill-current" /> Stop Live Sharing
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5" /> Start Live Sharing
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleSingleFix}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-xs font-medium text-slate-200 hover:bg-white/10"
              >
                <Crosshair className="h-3.5 w-3.5" /> Send Current GPS Once
              </button>
            </div>

            {lastFix && (
              <div className="rounded-xl border border-white/10 bg-slate-950/70 p-3 font-mono text-[11px] text-slate-300 tabular-nums">
                <div>
                  {lastFix.lat.toFixed(5)}, {lastFix.lng.toFixed(5)}
                </div>
                <div className="mt-0.5 text-slate-500">
                  {lastFix.accuracyM !== null ? `±${Math.round(lastFix.accuracyM)}m · ` : ''}
                  {lastFix.at}
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={handleUnpair}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/10 py-2 text-[11px] text-slate-400 hover:bg-white/5 hover:text-rose-300"
            >
              <LogOut className="h-3 w-3" /> Unpair from this browser
            </button>
          </div>
        )}

        {statusMsg && !error && (
          <div className="rounded-lg border border-blue-400/20 bg-blue-500/10 px-3 py-2 text-xs text-blue-200">
            {statusMsg}
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}
      </div>
    </div>
  );
}
