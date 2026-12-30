import { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  Check,
  Copy,
  Crosshair,
  Globe,
  Loader2,
  Orbit,
  Radio,
  Satellite,
  ShieldCheck,
  Smartphone,
  Square,
  X,
} from 'lucide-react';
import type {
  DeviceBeaconSession,
  DeviceBeaconState,
  IssPosition,
} from '../types/geo.ts';
import { formatCoordDecimal } from '../utils/geoMath.ts';

interface SpaceTrackModalProps {
  initialTab?: 'space' | 'device';
  iss: IssPosition | null;
  showIssOnMap: boolean;
  followIss: boolean;
  onToggleShowIss: () => void;
  onToggleFollowIss: () => void;
  onViewEarthFromSpace: () => void;
  onFlyToIss: () => void;
  onOpenSolarView: () => void;
  beaconSession: DeviceBeaconSession | null;
  beaconState: DeviceBeaconState | null;
  beaconCreating: boolean;
  followBeacon: boolean;
  onCreateBeacon: (label: string) => Promise<void>;
  onRevokeBeacon: () => Promise<void>;
  onToggleFollowBeacon: () => void;
  onFlyToBeacon: () => void;
  onClose: () => void;
}

export default function SpaceTrackModal({
  initialTab = 'space',
  iss,
  showIssOnMap,
  followIss,
  onToggleShowIss,
  onToggleFollowIss,
  onViewEarthFromSpace,
  onFlyToIss,
  onOpenSolarView,
  beaconSession,
  beaconState,
  beaconCreating,
  followBeacon,
  onCreateBeacon,
  onRevokeBeacon,
  onToggleFollowBeacon,
  onFlyToBeacon,
  onClose,
}: SpaceTrackModalProps) {
  const [tab, setTab] = useState<'space' | 'device'>(initialTab);
  const [labelInput, setLabelInput] = useState('My Phone');
  const [copied, setCopied] = useState(false);

  const shareOrigin =
    typeof window !== 'undefined' ? window.location.origin : '';
  const pairingUrl = beaconSession
    ? `${shareOrigin}/?beacon=${encodeURIComponent(beaconSession.id)}&key=${encodeURIComponent(beaconSession.writeKey)}`
    : '';

  const copyPairingLink = () => {
    if (!pairingUrl) return;
    navigator.clipboard?.writeText(pairingUrl).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };

  const latest = beaconState?.latest ?? null;
  const ageSec = latest ? Math.max(0, Math.round((Date.now() - latest.timestamp) / 1000)) : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm">
      <div className="tn-glass-strong tn-reticle relative w-full max-w-md overflow-hidden rounded-2xl border border-purple-500/35 text-slate-100 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-purple-400/40 bg-purple-600/20 text-purple-300">
              {tab === 'space' ? (
                <Orbit className="h-4 w-4" />
              ) : (
                <Smartphone className="h-4 w-4" />
              )}
            </div>
            <div>
              <h2 className="font-[family-name:var(--font-display)] text-sm font-semibold tracking-wide text-white">
                Space &amp; Device Tracker
              </h2>
              <p className="text-[10px] text-purple-300/80">
                Orbital satellite telemetry &amp; live consent-based phone tracking
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close Space & Device Tracker"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tab Switcher */}
        <div className="px-4 pt-3">
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-white/10 bg-slate-900/70 p-1">
            <button
              onClick={() => setTab('space')}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition ${
                tab === 'space'
                  ? 'bg-purple-600 text-white'
                  : 'text-slate-300 hover:bg-white/5 hover:text-white'
              }`}
            >
              <Orbit className="h-3.5 w-3.5" />
              View Space
            </button>
            <button
              onClick={() => setTab('device')}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition ${
                tab === 'device'
                  ? 'bg-purple-600 text-white'
                  : 'text-slate-300 hover:bg-white/5 hover:text-white'
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" />
              Track Mobile
            </button>
          </div>
        </div>

        <div className="max-h-[72vh] overflow-y-auto p-4 tn-scroll">
          {/* SPACE VIEW TAB */}
          {tab === 'space' && (
            <div className="space-y-3.5">
              {/* Quick Orbital Actions */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => {
                    onViewEarthFromSpace();
                    onClose();
                  }}
                  className="flex flex-col items-start gap-1 rounded-xl border border-purple-500/35 bg-purple-600/15 p-3 text-left transition hover:border-purple-400 hover:bg-purple-600/25"
                >
                  <Globe className="h-4 w-4 text-purple-300" />
                  <span className="text-xs font-semibold text-white">Earth From Orbit</span>
                  <span className="text-[10px] text-slate-400">Live day/night globe</span>
                </button>
                <button
                  onClick={() => {
                    onClose();
                    onOpenSolarView();
                  }}
                  className="flex flex-col items-start gap-1 rounded-xl border border-fuchsia-500/35 bg-fuchsia-600/15 p-3 text-left transition hover:border-fuchsia-400 hover:bg-fuchsia-600/25"
                >
                  <Orbit className="h-4 w-4 text-fuchsia-300" />
                  <span className="text-xs font-semibold text-white">Solar System</span>
                  <span className="text-[10px] text-slate-400">Live planetary orbits</span>
                </button>
              </div>

              {/* Live ISS Telemetry Card */}
              <div className="space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Satellite className="h-4 w-4 text-fuchsia-300" />
                    <div>
                      <div className="text-xs font-semibold text-white">
                        ISS Live Orbit (25544)
                      </div>
                      <div className="text-[10px] text-slate-400">
                        Real-time telemetry · updates every 4s
                      </div>
                    </div>
                  </div>
                  <button
                    onClick={onToggleShowIss}
                    className={`rounded-lg border px-2 py-1 text-[10px] font-semibold transition ${
                      showIssOnMap
                        ? 'border-fuchsia-400/60 bg-fuchsia-500/20 text-fuchsia-200'
                        : 'border-white/10 bg-white/5 text-slate-400'
                    }`}
                  >
                    {showIssOnMap ? 'Visible' : 'Hidden'}
                  </button>
                </div>

                {iss ? (
                  <>
                    <div className="grid grid-cols-3 gap-2 font-mono text-[11px] tabular-nums">
                      <div className="rounded-lg border border-white/10 bg-slate-950/60 p-2">
                        <div className="text-[9px] uppercase text-slate-400">Altitude</div>
                        <div className="mt-0.5 font-semibold text-purple-200">
                          {iss.altitudeKm} km
                        </div>
                      </div>
                      <div className="rounded-lg border border-white/10 bg-slate-950/60 p-2">
                        <div className="text-[9px] uppercase text-slate-400">Velocity</div>
                        <div className="mt-0.5 font-semibold text-fuchsia-200">
                          {iss.velocityKmh.toLocaleString()} km/h
                        </div>
                      </div>
                      <div className="rounded-lg border border-white/10 bg-slate-950/60 p-2">
                        <div className="text-[9px] uppercase text-slate-400">State</div>
                        <div className="mt-0.5 font-semibold capitalize text-emerald-300">
                          {iss.visibility}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span className="font-mono tabular-nums text-slate-300">
                        {formatCoordDecimal(iss.lat, iss.lng)}
                      </span>
                      <span>Footprint {iss.footprintKm.toLocaleString()} km</span>
                    </div>

                    <div className="flex gap-2">
                      <button
                        onClick={() => {
                          onFlyToIss();
                          onClose();
                        }}
                        className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-purple-600 py-2 text-xs font-semibold text-white hover:bg-purple-500"
                      >
                        <Crosshair className="h-3.5 w-3.5" />
                        Fly Above ISS
                      </button>
                      <button
                        onClick={onToggleFollowIss}
                        className={`rounded-lg border px-3 py-2 text-xs font-medium transition ${
                          followIss
                            ? 'border-fuchsia-400 bg-fuchsia-500/20 text-fuchsia-200'
                            : 'border-white/15 bg-white/5 text-slate-200 hover:bg-white/10'
                        }`}
                      >
                        {followIss ? 'Following' : 'Follow'}
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="flex items-center gap-2 py-2 text-xs text-slate-400">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-purple-400" />
                    Connecting to live ISS orbital feed…
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TRACK MOBILE DEVICE TAB */}
          {tab === 'device' && (
            <div className="space-y-3.5">
              <div className="flex items-start gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-2.5 text-[11px] text-emerald-200">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
                <span>
                  Consent-based live beacon: open or scan the pairing link on your phone and tap <strong>Start Sharing</strong>. You can revoke access anytime.
                </span>
              </div>

              {!beaconSession ? (
                <div className="space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-4">
                  <label className="block text-xs font-medium text-slate-200">
                    Device Label
                    <input
                      type="text"
                      value={labelInput}
                      onChange={(e) => setLabelInput(e.target.value)}
                      placeholder="e.g. My iPhone / Field Tablet"
                      className="mt-1.5 w-full rounded-lg border border-white/15 bg-slate-950/80 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-purple-400 focus:outline-none"
                    />
                  </label>
                  <button
                    onClick={() => onCreateBeacon(labelInput.trim() || 'Mobile Device')}
                    disabled={beaconCreating}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-purple-600 py-2.5 text-xs font-semibold text-white transition hover:bg-purple-500 disabled:opacity-50"
                  >
                    {beaconCreating ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Creating Instant Pairing Link…
                      </>
                    ) : (
                      <>
                        <Radio className="h-3.5 w-3.5" />
                        Create Instant Pairing Link
                      </>
                    )}
                  </button>
                </div>
              ) : (
                <div className="space-y-3 rounded-xl border border-purple-500/30 bg-purple-950/20 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-white">
                        {beaconSession.label}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px]">
                        <span
                          className={`h-2 w-2 rounded-full ${
                            latest ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400 animate-pulse'
                          }`}
                        />
                        <span className={latest ? 'text-emerald-300' : 'text-amber-200'}>
                          {latest
                            ? `Live · updated ${ageSec}s ago`
                            : 'Waiting for phone to open link…'}
                        </span>
                      </div>
                    </div>
                    <button
                      onClick={onRevokeBeacon}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[10px] font-semibold text-rose-200 hover:bg-rose-500/25"
                    >
                      <Square className="h-2.5 w-2.5 fill-current" />
                      Stop
                    </button>
                  </div>

                  {/* Live Scannable QR Code */}
                  {!latest && (
                    <div className="flex flex-col items-center gap-2 rounded-xl bg-white p-3">
                      <QRCodeSVG value={pairingUrl} size={148} level="M" includeMargin={false} />
                      <span className="text-[10px] font-medium text-slate-700">
                        Scan with phone camera to connect in seconds
                      </span>
                    </div>
                  )}

                  {/* Copy Link */}
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      readOnly
                      value={pairingUrl}
                      className="min-w-0 flex-1 rounded-lg border border-white/15 bg-slate-950/90 px-2.5 py-1.5 font-mono text-[10px] text-purple-200 focus:outline-none"
                    />
                    <button
                      onClick={copyPairingLink}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-purple-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-purple-500"
                    >
                      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copied ? 'Copied' : 'Copy'}
                    </button>
                  </div>

                  {/* Live Coordinates & Map Actions */}
                  {latest && (
                    <>
                      <div className="grid grid-cols-3 gap-2 font-mono text-[10px] tabular-nums">
                        <div className="rounded-lg border border-white/10 bg-slate-950/60 p-2">
                          <div className="text-[9px] uppercase text-slate-400">Accuracy</div>
                          <div className="mt-0.5 text-emerald-300">
                            {latest.accuracyM !== null ? `±${Math.round(latest.accuracyM)} m` : '—'}
                          </div>
                        </div>
                        <div className="rounded-lg border border-white/10 bg-slate-950/60 p-2">
                          <div className="text-[9px] uppercase text-slate-400">Speed</div>
                          <div className="mt-0.5 text-purple-200">
                            {latest.speedMps !== null
                              ? `${Math.round(latest.speedMps * 3.6)} km/h`
                              : '0 km/h'}
                          </div>
                        </div>
                        <div className="rounded-lg border border-white/10 bg-slate-950/60 p-2">
                          <div className="text-[9px] uppercase text-slate-400">Fixes</div>
                          <div className="mt-0.5 text-fuchsia-200">
                            {beaconState?.trail.length ?? 1}
                          </div>
                        </div>
                      </div>
                      <div className="font-mono text-[11px] tabular-nums text-slate-300">
                        {formatCoordDecimal(latest.lat, latest.lng)}
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() => {
                            onFlyToBeacon();
                            onClose();
                          }}
                          className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-purple-600 py-2 text-xs font-semibold text-white hover:bg-purple-500"
                        >
                          <Crosshair className="h-3.5 w-3.5" />
                          Fly to Device
                        </button>
                        <button
                          onClick={onToggleFollowBeacon}
                          className={`rounded-lg border px-3 py-2 text-xs font-medium transition ${
                            followBeacon
                              ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                              : 'border-white/15 bg-white/5 text-slate-200 hover:bg-white/10'
                          }`}
                        >
                          {followBeacon ? 'Following' : 'Auto-Follow'}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
