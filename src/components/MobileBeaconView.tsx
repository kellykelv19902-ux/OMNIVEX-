import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  Radio,
  ShieldCheck,
  Smartphone,
  Square,
} from 'lucide-react';
import { revokeDeviceBeacon, updateDeviceBeacon } from '../lib/api.ts';
import { formatCoordDecimal } from '../utils/geoMath.ts';

interface MobileBeaconViewProps {
  beaconId: string;
  writeKey: string;
}

export default function MobileBeaconView({ beaconId, writeKey }: MobileBeaconViewProps) {
  const [label, setLabel] = useState('My Phone');
  const [sharing, setSharing] = useState(false);
  const [status, setStatus] = useState<'idle' | 'starting' | 'active' | 'stopped' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastFix, setLastFix] = useState<{
    lat: number;
    lng: number;
    accuracyM: number | null;
    speedMps: number | null;
    at: string;
  } | null>(null);
  const [sentCount, setSentCount] = useState(0);
  const watchRef = useRef<number | null>(null);

  const stopSharing = async (revoke: boolean) => {
    if (watchRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchRef.current);
      watchRef.current = null;
    }
    setSharing(false);
    setStatus(revoke ? 'stopped' : 'idle');
    if (revoke) {
      await revokeDeviceBeacon(beaconId, writeKey);
    }
  };

  useEffect(() => {
    return () => {
      if (watchRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchRef.current);
      }
    };
  }, []);

  const startSharing = () => {
    if (!navigator.geolocation) {
      setStatus('error');
      setErrorMsg('Geolocation is not supported on this device or browser.');
      return;
    }
    setStatus('starting');
    setErrorMsg(null);
    setSharing(true);

    watchRef.current = navigator.geolocation.watchPosition(
      async (pos) => {
        const { latitude, longitude, accuracy, speed, heading } = pos.coords;
        const res = await updateDeviceBeacon(beaconId, {
          writeKey,
          lat: latitude,
          lng: longitude,
          accuracyM: Number.isFinite(accuracy) ? accuracy : null,
          speedMps: typeof speed === 'number' && speed >= 0 ? speed : null,
          headingDeg: typeof heading === 'number' ? heading : null,
          label: label.trim() || 'My Phone',
        });
        if (!res.ok) {
          setStatus('error');
          setErrorMsg(res.error || 'Pairing session ended by viewer.');
          await stopSharing(false);
          return;
        }
        setStatus('active');
        setSentCount((c) => c + 1);
        setLastFix({
          lat: latitude,
          lng: longitude,
          accuracyM: Number.isFinite(accuracy) ? accuracy : null,
          speedMps: typeof speed === 'number' && speed >= 0 ? speed : null,
          at: new Date().toLocaleTimeString(),
        });
      },
      (err) => {
        setStatus('error');
        setSharing(false);
        setErrorMsg(
          err.code === 1
            ? 'Location permission denied. Allow location access in your browser settings and try again.'
            : 'Unable to acquire GPS fix. Move near a window or outdoors and retry.',
        );
      },
      {
        enableHighAccuracy: true,
        maximumAge: 3000,
        timeout: 15000,
      },
    );
  };

  return (
    <div className="earth-space-backdrop flex min-h-screen w-full items-center justify-center p-4 text-slate-100">
      <div className="tn-glass-strong tn-reticle w-full max-w-sm space-y-5 rounded-2xl border border-purple-500/40 p-6 shadow-2xl">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-purple-400/40 bg-purple-600/20 text-purple-300">
            <Smartphone className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-[family-name:var(--font-display)] text-base font-bold text-white">
              OMNIVEX Mobile Beacon
            </h1>
            <p className="text-[11px] text-purple-300">
              Live GPS uplink · consent-based
            </p>
          </div>
        </div>

        <div className="flex items-start gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3 text-xs text-emerald-100">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
          <span>
            Your live coordinates, accuracy, and speed are sent only to the paired viewer while sharing is active. Tap Stop anytime to disconnect.
          </span>
        </div>

        {!sharing && status !== 'stopped' && (
          <label className="block text-xs font-medium text-slate-200">
            Display Name
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-white/15 bg-slate-950/85 px-3 py-2 text-sm text-white focus:border-purple-400 focus:outline-none"
            />
          </label>
        )}

        {status === 'active' && lastFix && (
          <div className="space-y-2 rounded-xl border border-emerald-500/35 bg-emerald-950/30 p-3.5 text-xs">
            <div className="flex items-center justify-between text-emerald-300">
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <CheckCircle2 className="h-4 w-4" />
                Streaming Live
              </span>
              <span className="font-mono text-[10px]">{sentCount} fixes</span>
            </div>
            <div className="font-mono text-sm tabular-nums text-white">
              {formatCoordDecimal(lastFix.lat, lastFix.lng)}
            </div>
            <div className="flex items-center justify-between font-mono text-[10px] text-slate-300">
              <span>±{lastFix.accuracyM !== null ? Math.round(lastFix.accuracyM) : '—'} m</span>
              <span>Updated {lastFix.at}</span>
            </div>
          </div>
        )}

        {status === 'starting' && (
          <div className="flex items-center gap-2 rounded-xl border border-purple-500/30 bg-purple-950/30 p-3 text-xs text-purple-200">
            <Loader2 className="h-4 w-4 animate-spin text-purple-400" />
            Waiting for GPS permission &amp; first satellite fix…
          </div>
        )}

        {status === 'stopped' && (
          <div className="rounded-xl border border-white/15 bg-white/5 p-3.5 text-center text-xs text-slate-200">
            Sharing stopped and pairing session revoked. You can safely close this tab.
          </div>
        )}

        {errorMsg && (
          <div className="rounded-xl border border-rose-500/35 bg-rose-500/15 p-3 text-xs text-rose-200">
            {errorMsg}
          </div>
        )}

        {status !== 'stopped' && (
          <div className="space-y-2">
            {!sharing ? (
              <button
                onClick={startSharing}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-purple-600 py-3.5 text-sm font-semibold text-white shadow-lg transition hover:bg-purple-500"
              >
                <Radio className="h-4 w-4" />
                Start Sharing My Location
              </button>
            ) : (
              <button
                onClick={() => stopSharing(true)}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-rose-600 py-3.5 text-sm font-semibold text-white shadow-lg transition hover:bg-rose-500"
              >
                <Square className="h-4 w-4 fill-current" />
                Stop Sharing &amp; Disconnect
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
