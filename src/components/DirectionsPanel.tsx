import { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bike,
  Bookmark,
  Car,
  CornerUpLeft,
  CornerUpRight,
  Download,
  Flag,
  Footprints,
  Loader2,
  LocateFixed,
  Mountain,
  Navigation,
  Plus,
  X,
} from 'lucide-react';
import type {
  ComputedRoute,
  ElevationProfileResponse,
  GeoPoint,
  SearchResult,
  TravelMode,
} from '../types/geo.ts';
import { searchLocations } from '../lib/api.ts';
import { formatDistance, formatDuration } from '../utils/geoMath.ts';
import { exportRouteCoordinates } from '../utils/geoFormats.ts';

interface DirectionsPanelProps {
  mode: TravelMode;
  onModeChange: (mode: TravelMode) => void;
  origin: GeoPoint | null;
  destination: GeoPoint | null;
  waypoints: GeoPoint[];
  onOriginChange: (pt: GeoPoint | null) => void;
  onDestinationChange: (pt: GeoPoint | null) => void;
  onWaypointsChange: (wps: GeoPoint[]) => void;
  onSwap: () => void;
  onUseMyGps: () => void;
  routes: ComputedRoute[];
  selectedRouteIndex: number;
  onSelectRoute: (idx: number) => void;
  routing: boolean;
  routeError: string | null;
  elevationProfile: ElevationProfileResponse | null;
  elevationLoading: boolean;
  onCompute: () => void;
  onClearRoute: () => void;
  onFocusStep: (lng: number, lat: number) => void;
  onSaveRoute: (route: ComputedRoute) => Promise<void>;
  isSignedIn: boolean;
  hasGps: boolean;
}

type ActiveField = { kind: 'origin' } | { kind: 'dest' } | { kind: 'waypoint'; idx: number } | null;

function ElevationProfileChart({
  profile,
  loading,
  onSelectPoint,
}: {
  profile: ElevationProfileResponse | null;
  loading: boolean;
  onSelectPoint: (lng: number, lat: number) => void;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (loading) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-3 text-[11px] text-slate-400">
        <Loader2 className="h-3.5 w-3.5 animate-spin text-purple-400" />
        Computing terrain elevation profile…
      </div>
    );
  }

  if (!profile || profile.points.length < 2) return null;

  const pts = profile.points;
  const minE = profile.minElevM ?? 0;
  const maxE = profile.maxElevM ?? 100;
  const spanE = Math.max(10, maxE - minE);
  const maxDist = Math.max(1, pts[pts.length - 1].distanceM);

  const W = 280;
  const H = 84;
  const padY = 8;

  const coords = pts.map((p) => {
    const x = (p.distanceM / maxDist) * W;
    const y = H - padY - ((p.elevationM - minE) / spanE) * (H - padY * 2);
    return { x, y, p };
  });

  const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L${W},${H} L0,${H} Z`;
  const hovered = hoverIdx !== null ? coords[hoverIdx] : null;

  return (
    <div className="space-y-2 rounded-xl border border-purple-500/20 bg-purple-950/20 p-3">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="flex items-center gap-1.5 font-medium text-purple-200">
          <Mountain className="h-3.5 w-3.5 text-fuchsia-300" />
          Elevation Profile
        </span>
        <div className="flex items-center gap-2 font-mono text-[10px] tabular-nums">
          <span className="text-emerald-300">↗ {profile.totalAscentM} m</span>
          <span className="text-rose-300">↘ {profile.totalDescentM} m</span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-20 w-full cursor-crosshair overflow-visible"
        onMouseLeave={() => setHoverIdx(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
          const targetIdx = Math.round(relX * (coords.length - 1));
          setHoverIdx(targetIdx);
        }}
        onClick={() => {
          if (hovered) onSelectPoint(hovered.p.lng, hovered.p.lat);
        }}
      >
        <defs>
          <linearGradient id="tnElevGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#c084fc" stopOpacity="0.48" />
            <stop offset="100%" stopColor="#581c87" stopOpacity="0.05" />
          </linearGradient>
        </defs>
        <path d={areaPath} fill="url(#tnElevGrad)" />
        <path d={linePath} fill="none" stroke="#c084fc" strokeWidth="2" strokeLinejoin="round" />
        {hovered && (
          <>
            <line
              x1={hovered.x}
              x2={hovered.x}
              y1={0}
              y2={H}
              stroke="#f0abfc"
              strokeWidth="1"
              strokeDasharray="2 2"
            />
            <circle cx={hovered.x} cy={hovered.y} r="3.5" fill="#f0abfc" stroke="#090414" strokeWidth="1.5" />
          </>
        )}
      </svg>

      <div className="flex items-center justify-between font-mono text-[10px] tabular-nums text-slate-400">
        {hovered ? (
          <>
            <span className="text-fuchsia-200">{hovered.p.elevationM} m elev</span>
            <span>@ {formatDistance(hovered.p.distanceM)}</span>
          </>
        ) : (
          <>
            <span>Min {minE} m</span>
            <span>Max {maxE} m</span>
          </>
        )}
      </div>
    </div>
  );
}

export default function DirectionsPanel({
  mode,
  onModeChange,
  origin,
  destination,
  waypoints,
  onOriginChange,
  onDestinationChange,
  onWaypointsChange,
  onSwap,
  onUseMyGps,
  routes,
  selectedRouteIndex,
  onSelectRoute,
  routing,
  routeError,
  elevationProfile,
  elevationLoading,
  onCompute,
  onClearRoute,
  onFocusStep,
  onSaveRoute,
  isSignedIn,
  hasGps,
}: DirectionsPanelProps) {
  const [originText, setOriginText] = useState(origin?.label ?? '');
  const [destText, setDestText] = useState(destination?.label ?? '');
  const [wpTexts, setWpTexts] = useState<string[]>([]);
  const [activeField, setActiveField] = useState<ActiveField>(null);
  const [suggestions, setSuggestions] = useState<SearchResult[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);

  useEffect(() => {
    setOriginText(origin?.label ?? (origin ? `${origin.lat.toFixed(4)}, ${origin.lng.toFixed(4)}` : ''));
  }, [origin?.lat, origin?.lng, origin?.label]);

  useEffect(() => {
    setDestText(
      destination?.label ?? (destination ? `${destination.lat.toFixed(4)}, ${destination.lng.toFixed(4)}` : ''),
    );
  }, [destination?.lat, destination?.lng, destination?.label]);

  useEffect(() => {
    setWpTexts(
      waypoints.map((w) => w.label ?? `${w.lat.toFixed(4)}, ${w.lng.toFixed(4)}`),
    );
  }, [waypoints]);

  useEffect(() => {
    if (!activeField) {
      setSuggestions([]);
      return;
    }
    const q =
      activeField.kind === 'origin'
        ? originText
        : activeField.kind === 'dest'
          ? destText
          : wpTexts[activeField.idx] ?? '';
    if (q.trim().length < 2) {
      setSuggestions([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await searchLocations(q);
        setSuggestions(res.slice(0, 5));
      } catch {
        setSuggestions([]);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [originText, destText, wpTexts, activeField]);

  const activeRoute = routes[selectedRouteIndex] ?? null;

  const handleSave = async () => {
    if (!activeRoute) return;
    setSaving(true);
    setSaveMsg(null);
    try {
      await onSaveRoute(activeRoute);
      setSaveMsg('Route saved to your account.');
    } catch {
      setSaveMsg('Sign in to save routes.');
    } finally {
      setSaving(false);
    }
  };

  const addEmptyWaypoint = () => {
    if (waypoints.length >= 6) return;
    setWpTexts((prev) => [...prev, '']);
    setActiveField({ kind: 'waypoint', idx: wpTexts.length });
  };

  const moveWaypoint = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= waypoints.length) return;
    const next = [...waypoints];
    const [item] = next.splice(idx, 1);
    next.splice(target, 0, item);
    onWaypointsChange(next);
  };

  const removeWaypoint = (idx: number) => {
    onWaypointsChange(waypoints.filter((_, i) => i !== idx));
    setWpTexts((prev) => prev.filter((_, i) => i !== idx));
    setActiveField(null);
  };

  const renderWaypointInputs = Math.max(waypoints.length, wpTexts.length);

  const modes: Array<{ id: TravelMode; label: string; icon: React.ReactNode }> = [
    { id: 'driving', label: 'Drive', icon: <Car className="h-3.5 w-3.5" /> },
    { id: 'walking', label: 'Walk', icon: <Footprints className="h-3.5 w-3.5" /> },
    { id: 'cycling', label: 'Cycle', icon: <Bike className="h-3.5 w-3.5" /> },
  ];

  return (
    <div className="space-y-4">
      {/* Mode Switcher */}
      <div className="grid grid-cols-3 gap-1 rounded-xl border border-white/10 bg-slate-900/70 p-1">
        {modes.map((m) => (
          <button
            key={m.id}
            onClick={() => onModeChange(m.id)}
            className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition whitespace-nowrap ${
              mode === m.id
                ? 'bg-purple-600 text-white'
                : 'text-slate-300 hover:bg-white/5 hover:text-white'
            }`}
          >
            {m.icon}
            {m.label}
          </button>
        ))}
      </div>

      {/* Start, Intermediate Stops & Destination Inputs */}
      <div className="relative space-y-2">
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <span className="pointer-events-none absolute left-3 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full bg-emerald-400" />
            <input
              type="text"
              value={originText}
              onFocus={() => setActiveField({ kind: 'origin' })}
              onBlur={() =>
                setTimeout(() => setActiveField((f) => (f?.kind === 'origin' ? null : f)), 180)
              }
              onKeyDown={(e) => {
                if (e.key === 'Escape') setActiveField(null);
              }}
              onChange={(e) => {
                setOriginText(e.target.value);
                setActiveField({ kind: 'origin' });
              }}
              placeholder="Choose starting point…"
              className="w-full rounded-lg border border-white/15 bg-slate-900/90 py-2 pl-8 pr-8 text-xs text-white placeholder-slate-400 focus:border-purple-500 focus:outline-none"
            />
            {originText && (
              <button
                onClick={() => {
                  setOriginText('');
                  onOriginChange(null);
                }}
                aria-label="Clear origin"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <button
            onClick={onUseMyGps}
            title={hasGps ? 'Use current GPS location' : 'Request GPS location'}
            aria-label="Use my GPS location as start"
            className="shrink-0 rounded-lg border border-white/10 bg-white/5 p-2 text-slate-300 hover:bg-white/15 hover:text-white"
          >
            <LocateFixed className="h-4 w-4" />
          </button>
        </div>

        {/* Intermediate Stops */}
        {Array.from({ length: renderWaypointInputs }).map((_, idx) => (
          <div key={`wp-row-${idx}`} className="flex items-center gap-1.5">
            <div className="relative flex-1">
              <span className="pointer-events-none absolute left-2.5 top-1/2 flex h-4 w-4 -translate-y-1/2 items-center justify-center rounded-full bg-purple-500/80 font-mono text-[9px] font-bold text-white">
                {idx + 1}
              </span>
              <input
                type="text"
                value={wpTexts[idx] ?? ''}
                onFocus={() => setActiveField({ kind: 'waypoint', idx })}
                onBlur={() =>
                  setTimeout(
                    () =>
                      setActiveField((f) =>
                        f?.kind === 'waypoint' && f.idx === idx ? null : f,
                      ),
                    180,
                  )
                }
                onChange={(e) => {
                  const val = e.target.value;
                  setWpTexts((prev) => {
                    const copy = [...prev];
                    copy[idx] = val;
                    return copy;
                  });
                  setActiveField({ kind: 'waypoint', idx });
                }}
                placeholder={`Intermediate stop ${idx + 1}…`}
                className="w-full rounded-lg border border-purple-500/25 bg-slate-900/90 py-1.5 pl-8 pr-2 text-xs text-white placeholder-slate-500 focus:border-purple-400 focus:outline-none"
              />
            </div>
            {waypoints.length > 1 && idx < waypoints.length && (
              <div className="flex flex-col">
                <button
                  onClick={() => moveWaypoint(idx, -1)}
                  disabled={idx === 0}
                  aria-label="Move stop up"
                  className="text-slate-400 hover:text-white disabled:opacity-30"
                >
                  <ArrowUp className="h-3 w-3" />
                </button>
                <button
                  onClick={() => moveWaypoint(idx, 1)}
                  disabled={idx === waypoints.length - 1}
                  aria-label="Move stop down"
                  className="text-slate-400 hover:text-white disabled:opacity-30"
                >
                  <ArrowDown className="h-3 w-3" />
                </button>
              </div>
            )}
            <button
              onClick={() => removeWaypoint(idx)}
              aria-label={`Remove stop ${idx + 1}`}
              className="shrink-0 rounded-lg border border-white/10 bg-white/5 p-1.5 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}

        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <span className="pointer-events-none absolute left-3 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full bg-rose-400" />
            <input
              type="text"
              value={destText}
              onFocus={() => setActiveField({ kind: 'dest' })}
              onBlur={() =>
                setTimeout(() => setActiveField((f) => (f?.kind === 'dest' ? null : f)), 180)
              }
              onKeyDown={(e) => {
                if (e.key === 'Escape') setActiveField(null);
              }}
              onChange={(e) => {
                setDestText(e.target.value);
                setActiveField({ kind: 'dest' });
              }}
              placeholder="Choose destination…"
              className="w-full rounded-lg border border-white/15 bg-slate-900/90 py-2 pl-8 pr-8 text-xs text-white placeholder-slate-400 focus:border-purple-500 focus:outline-none"
            />
            {destText && (
              <button
                onClick={() => {
                  setDestText('');
                  onDestinationChange(null);
                }}
                aria-label="Clear destination"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <button
            onClick={onSwap}
            title="Swap start and destination"
            aria-label="Swap start and destination"
            className="shrink-0 rounded-lg border border-white/10 bg-white/5 p-2 text-slate-300 hover:bg-white/15 hover:text-white"
          >
            <ArrowUpDown className="h-4 w-4" />
          </button>
        </div>

        {/* Add intermediate stop button */}
        {wpTexts.length < 6 && (
          <button
            type="button"
            onClick={addEmptyWaypoint}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-purple-300 hover:bg-purple-500/15 hover:text-purple-200"
          >
            <Plus className="h-3 w-3" />
            Add stop
          </button>
        )}

        {/* Autocomplete Dropdown */}
        {activeField && suggestions.length > 0 && (
          <div className="tn-glass-strong absolute left-0 right-0 z-20 rounded-xl p-1 shadow-xl">
            {suggestions.map((item) => (
              <button
                key={item.id}
                onClick={() => {
                  const pt: GeoPoint = { lat: item.lat, lng: item.lng, label: item.name };
                  if (activeField.kind === 'origin') {
                    onOriginChange(pt);
                    setOriginText(item.name);
                  } else if (activeField.kind === 'dest') {
                    onDestinationChange(pt);
                    setDestText(item.name);
                  } else {
                    const nextWps = [...waypoints];
                    nextWps[activeField.idx] = pt;
                    onWaypointsChange(nextWps.filter(Boolean));
                    setWpTexts((prev) => {
                      const copy = [...prev];
                      copy[activeField.idx] = item.name;
                      return copy;
                    });
                  }
                  setActiveField(null);
                  setSuggestions([]);
                }}
                className="w-full rounded-lg px-2.5 py-2 text-left text-xs transition hover:bg-white/10"
              >
                <div className="truncate font-medium text-white">{item.name}</div>
                <div className="truncate text-[11px] text-slate-400">{item.displayName}</div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Compute & Clear Actions */}
      <div className="flex gap-2">
        <button
          onClick={onCompute}
          disabled={!origin || !destination || routing}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-purple-600 py-2.5 text-xs font-semibold text-white transition hover:bg-purple-500 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {routing ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Calculating…
            </>
          ) : (
            <>
              <Navigation className="h-3.5 w-3.5" />
              {waypoints.length > 0 ? `Get Route (${waypoints.length + 2} stops)` : 'Get Route'}
            </>
          )}
        </button>
        {(routes.length > 0 || origin || destination || waypoints.length > 0) && (
          <button
            onClick={onClearRoute}
            className="rounded-xl border border-white/15 bg-white/5 px-3 py-2.5 text-xs font-medium text-slate-200 hover:bg-white/10"
          >
            Clear
          </button>
        )}
      </div>

      {routeError && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          {routeError}
        </div>
      )}

      {/* Route Alternatives */}
      {routes.length > 0 && (
        <div className="space-y-3 border-t border-white/10 pt-3">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>{routes.length} route option{routes.length > 1 ? 's' : ''}</span>
            <span className="truncate text-[10px]">{routes[0].provider}</span>
          </div>

          <div className="space-y-1.5">
            {routes.map((route, idx) => {
              const active = idx === selectedRouteIndex;
              return (
                <button
                  key={route.id}
                  onClick={() => onSelectRoute(idx)}
                  className={`w-full rounded-xl border px-3 py-2.5 text-left transition ${
                    active
                      ? 'border-purple-500/70 bg-purple-600/15'
                      : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.07]'
                  }`}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-mono text-base font-semibold tabular-nums text-white">
                      {formatDuration(route.durationS)}
                    </span>
                    <span className="font-mono text-xs tabular-nums text-slate-300">
                      {formatDistance(route.distanceM)}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-xs text-slate-400">
                    via {route.summary}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Route Elevation Profile Chart */}
          <ElevationProfileChart
            profile={elevationProfile}
            loading={elevationLoading}
            onSelectPoint={onFocusStep}
          />

          {/* Save & Export Actions */}
          {activeRoute && (
            <div className="space-y-2 pt-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  onClick={handleSave}
                  disabled={saving || !isSignedIn}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10 disabled:opacity-45"
                >
                  <Bookmark className="h-3.5 w-3.5 text-purple-400" />
                  {saving ? 'Saving…' : isSignedIn ? 'Save Route' : 'Sign in to Save'}
                </button>
                <div className="flex items-center gap-1">
                  {(['gpx', 'kml', 'geojson'] as const).map((fmt) => (
                    <button
                      key={fmt}
                      onClick={() =>
                        exportRouteCoordinates(
                          `${origin?.label || 'Start'} to ${destination?.label || 'End'}`,
                          activeRoute.geometry.coordinates,
                          fmt,
                        )
                      }
                      title={`Export active route as ${fmt.toUpperCase()}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-purple-500/25 bg-purple-500/10 px-2 py-1.5 text-[10px] font-semibold uppercase text-purple-200 hover:bg-purple-500/25"
                    >
                      <Download className="h-2.5 w-2.5" />
                      {fmt}
                    </button>
                  ))}
                </div>
              </div>
              {saveMsg && <span className="block text-[11px] text-purple-300">{saveMsg}</span>}
            </div>
          )}

          {/* Turn-by-Turn Instructions */}
          {activeRoute && activeRoute.steps.length > 0 && (
            <div className="border-t border-white/10 pt-3">
              <div className="mb-2 text-xs font-medium text-slate-300">
                Turn-by-Turn Directions
              </div>
              <div className="divide-y divide-white/10">
                {activeRoute.steps.map((step, i) => {
                  const mod = step.maneuverModifier || '';
                  const isLeft = mod.includes('left');
                  const isRight = mod.includes('right');
                  const isArrive = step.maneuverType === 'arrive';
                  return (
                    <button
                      key={`${step.maneuverType}-${i}`}
                      onClick={() => onFocusStep(step.location[0], step.location[1])}
                      className="flex w-full items-start gap-2.5 rounded-md px-1 py-2 text-left transition hover:bg-white/5"
                    >
                      <span className="mt-0.5 shrink-0 text-purple-400">
                        {isArrive ? (
                          <Flag className="h-3.5 w-3.5 text-rose-400" />
                        ) : isLeft ? (
                          <CornerUpLeft className="h-3.5 w-3.5" />
                        ) : isRight ? (
                          <CornerUpRight className="h-3.5 w-3.5" />
                        ) : (
                          <Navigation className="h-3.5 w-3.5" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs text-slate-100">{step.instruction}</div>
                        <div className="mt-0.5 font-mono text-[10px] tabular-nums text-slate-500">
                          {step.distanceM > 0 ? formatDistance(step.distanceM) : ''}
                          {step.durationS > 0 ? ` · ${formatDuration(step.durationS)}` : ''}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
