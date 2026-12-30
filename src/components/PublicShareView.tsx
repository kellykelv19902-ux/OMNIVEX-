import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Map as MapLibreMap,
  Marker as MapLibreMarker,
  NavigationControl,
  type GeoJSONSource,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  Battery,
  Clock,
  Loader2,
  LocateFixed,
  PauseCircle,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { fetchPublicShareLink, type PublicDeviceSharePayload } from '../lib/platformApi.ts';

function signalBadge(state: PublicDeviceSharePayload['signalState']): { text: string; dot: string; textCls: string } {
  switch (state) {
    case 'live':
      return { text: 'Live', dot: 'bg-emerald-400 animate-pulse', textCls: 'text-emerald-300' };
    case 'delayed':
      return { text: 'Delayed', dot: 'bg-amber-400', textCls: 'text-amber-300' };
    case 'offline':
      return { text: 'Offline', dot: 'bg-slate-400', textCls: 'text-slate-300' };
    default:
      return { text: 'Waiting', dot: 'bg-slate-500', textCls: 'text-slate-400' };
  }
}

export default function PublicShareView({ shareToken }: { shareToken: string }) {
  const [data, setData] = useState<PublicDeviceSharePayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [remainingText, setRemainingText] = useState('');
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markerRef = useRef<MapLibreMarker | null>(null);
  const centeredOnceRef = useRef(false);

  const loadShare = useCallback(async () => {
    try {
      const payload = await fetchPublicShareLink(shareToken);
      setData(payload);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Share link unavailable.');
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [shareToken]);

  useEffect(() => {
    void loadShare();
    const poll = window.setInterval(() => {
      void loadShare();
    }, 10_000);
    return () => window.clearInterval(poll);
  }, [loadShare]);

  useEffect(() => {
    if (!data?.expiresAt) return;
    const update = () => {
      const diffMs = new Date(data.expiresAt).getTime() - Date.now();
      if (diffMs <= 0) {
        setRemainingText('Expired');
        return;
      }
      const mins = Math.floor(diffMs / 60_000);
      if (mins < 60) {
        setRemainingText(`${mins}m left`);
      } else {
        const hrs = Math.floor(mins / 60);
        const remM = mins % 60;
        setRemainingText(remM > 0 ? `${hrs}h ${remM}m left` : `${hrs}h left`);
      }
    };
    update();
    const timer = window.setInterval(update, 30_000);
    return () => window.clearInterval(timer);
  }, [data?.expiresAt]);

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const map = new MapLibreMap({
      container: mapContainerRef.current,
      style: {
        version: 8,
        sources: {
          basemap: {
            type: 'raster',
            tiles: ['https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png'],
            tileSize: 256,
            attribution: '© OpenStreetMap © CARTO',
          },
          trail: {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
        },
        layers: [
          { id: 'basemap', type: 'raster', source: 'basemap' },
          {
            id: 'trail-line',
            type: 'line',
            source: 'trail',
            paint: {
              'line-color': '#38bdf8',
              'line-width': 3.5,
              'line-opacity': 0.85,
            },
          },
        ],
      },
      center: [0, 20],
      zoom: 2,
    });
    map.addControl(new NavigationControl({ showCompass: false }), 'bottom-right');
    mapRef.current = map;

    return () => {
      markerRef.current?.remove();
      markerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !data || data.sharingPaused || data.lat === null || data.lng === null) {
      markerRef.current?.remove();
      markerRef.current = null;
      return;
    }

    const color =
      data.signalState === 'live'
        ? '#10b981'
        : data.signalState === 'delayed'
          ? '#f59e0b'
          : '#64748b';

    if (!markerRef.current) {
      const el = document.createElement('div');
      el.className = 'h-4 w-4 rounded-full border-2 border-white shadow-lg';
      el.style.backgroundColor = color;
      markerRef.current = new MapLibreMarker({ element: el })
        .setLngLat([data.lng, data.lat])
        .addTo(map);
    } else {
      markerRef.current.getElement().style.backgroundColor = color;
      markerRef.current.setLngLat([data.lng, data.lat]);
    }

    const updateTrail = () => {
      const src = map.getSource('trail') as GeoJSONSource | undefined;
      if (!src) return;
      if (data.includeTrail && data.trail.length >= 2) {
        src.setData({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: {},
              geometry: {
                type: 'LineString',
                coordinates: data.trail.map((p) => [p.lng, p.lat]),
              },
            },
          ],
        });
      } else {
        src.setData({ type: 'FeatureCollection', features: [] });
      }
    };

    if (map.isStyleLoaded()) {
      updateTrail();
    } else {
      map.once('load', updateTrail);
    }

    if (!centeredOnceRef.current) {
      centeredOnceRef.current = true;
      map.flyTo({ center: [data.lng, data.lat], zoom: 14, duration: 900 });
    }
  }, [data]);

  const badge = data ? signalBadge(data.signalState) : null;

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-slate-950 text-slate-100">
      <div ref={mapContainerRef} className="h-full w-full" />

      {/* Top info bar */}
      <div className="pointer-events-none fixed inset-x-0 top-0 z-20 flex justify-center p-3">
        <div className="tn-glass-strong pointer-events-auto w-full max-w-md rounded-2xl border border-white/15 p-3.5 shadow-2xl">
          {loading ? (
            <div className="flex items-center gap-2 text-xs text-slate-300">
              <Loader2 className="h-4 w-4 animate-spin text-blue-400" /> Loading live share link...
            </div>
          ) : error ? (
            <div className="flex items-start gap-2.5 text-xs text-rose-200">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <div>
                <div className="font-semibold">Link unavailable</div>
                <p className="mt-0.5 text-slate-400">{error}</p>
              </div>
            </div>
          ) : data ? (
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-semibold text-white">
                      {data.deviceName}
                    </span>
                    {badge && !data.sharingPaused && (
                      <span className={`inline-flex items-center gap-1 text-[11px] font-medium ${badge.textCls}`}>
                        <span className={`h-1.5 w-1.5 rounded-full ${badge.dot}`} />
                        {badge.text}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400">
                    {data.label && <span>{data.label}</span>}
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" /> {remainingText || 'Active'}
                    </span>
                    <span>Read-only</span>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {!data.sharingPaused && data.lat !== null && data.lng !== null && (
                    <button
                      type="button"
                      onClick={() =>
                        mapRef.current?.flyTo({
                          center: [data.lng!, data.lat!],
                          zoom: 14,
                          duration: 700,
                        })
                      }
                      aria-label="Center on device"
                      className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
                    >
                      <LocateFixed className="h-4 w-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void loadShare()}
                    aria-label="Refresh location"
                    className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {data.sharingPaused ? (
                <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                  <PauseCircle className="h-4 w-4 shrink-0 text-amber-400" />
                  The owner has temporarily paused location sharing.
                </div>
              ) : data.lat !== null && data.lng !== null ? (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2 font-mono text-[11px] text-slate-300 tabular-nums">
                  <span>
                    {data.lat.toFixed(5)}, {data.lng.toFixed(5)}
                    {data.accuracyM !== null ? ` ±${Math.round(data.accuracyM)}m` : ''}
                  </span>
                  <span className="inline-flex items-center gap-2 text-slate-400">
                    {data.speedMps !== null && data.speedMps >= 0
                      ? `${Math.round(data.speedMps * 3.6)} km/h`
                      : null}
                    {data.batteryPct !== null ? (
                      <span className="inline-flex items-center gap-0.5">
                        <Battery className="h-3 w-3" /> {data.batteryPct}%
                      </span>
                    ) : null}
                  </span>
                </div>
              ) : (
                <p className="text-xs text-slate-400">Waiting for first GPS fix from this device...</p>
              )}
            </div>
          ) : null}
        </div>
      </div>

      <div className="pointer-events-none fixed bottom-3 left-3 z-20 rounded-lg border border-white/10 bg-slate-950/75 px-2.5 py-1 text-[10px] font-medium tracking-wider text-slate-400 uppercase backdrop-blur">
        OMNIVEX · Temporary Live Share
      </div>
    </div>
  );
}
