import { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Camera,
  Download,
  FileUp,
  Focus,
  LogIn,
  MapPin,
  Play,
  Plus,
  Route,
  Square,
  Trash2,
} from 'lucide-react';
import type {
  CameraTour,
  CustomMarker,
  ImportedGeoLayer,
  LocationHistoryPoint,
  SavedRoute,
  TourStop,
} from '../types/geo.ts';
import { formatCoordDecimal, formatDistance, formatDuration } from '../utils/geoMath.ts';
import {
  exportHistoryToGPX,
  exportMarkersToGPX,
  exportMarkersToGeoJSON,
  exportMarkersToKML,
  exportSavedRoute,
  parseGeoFile,
} from '../utils/geoFormats.ts';

interface PlacesPanelProps {
  isSignedIn: boolean;
  markers: CustomMarker[];
  savedRoutes: SavedRoute[];
  historyPoints: LocationHistoryPoint[];
  importedGeo: ImportedGeoLayer[];
  tours: CameraTour[];
  activeTourId: string | null;
  onSignIn: () => Promise<void>;
  onSelectMarker: (m: CustomMarker) => void;
  onDeleteMarker: (id: number) => Promise<void>;
  onLoadRoute: (r: SavedRoute) => void;
  onDeleteRoute: (id: number) => Promise<void>;
  onImportGeoLayer: (layer: ImportedGeoLayer) => void;
  onRemoveGeoLayer: (id: string) => void;
  onFitGeoLayer: (layer: ImportedGeoLayer) => void;
  onToursChange: (tours: CameraTour[]) => void;
  onCaptureCurrentStop: () => Omit<TourStop, 'id' | 'label' | 'durationSec'>;
  onPlayTour: (tour: CameraTour) => void;
  onStopTour: () => void;
  onPreviewStop: (stop: TourStop) => void;
}

export default function PlacesPanel({
  isSignedIn,
  markers,
  savedRoutes,
  historyPoints,
  importedGeo,
  tours,
  activeTourId,
  onSignIn,
  onSelectMarker,
  onDeleteMarker,
  onLoadRoute,
  onDeleteRoute,
  onImportGeoLayer,
  onRemoveGeoLayer,
  onFitGeoLayer,
  onToursChange,
  onCaptureCurrentStop,
  onPlayTour,
  onStopTour,
  onPreviewStop,
}: PlacesPanelProps) {
  const [section, setSection] = useState<'saved' | 'tours' | 'io'>('saved');
  const [importError, setImportError] = useState<string | null>(null);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [newTourName, setNewTourName] = useState('');
  const [expandedTourId, setExpandedTourId] = useState<string | null>(tours[0]?.id ?? null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileImport = async (file: File | undefined) => {
    if (!file) return;
    setImportError(null);
    setImportMsg(null);
    try {
      if (file.size > 5 * 1024 * 1024) {
        throw new Error('File exceeds the 5 MB safety limit.');
      }
      const text = await file.text();
      const parsed = parseGeoFile(file.name, text);
      const layer: ImportedGeoLayer = {
        id: `geo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: file.name,
        format: parsed.format,
        data: parsed.data,
        bounds: parsed.bounds,
      };
      onImportGeoLayer(layer);
      setImportMsg(
        `Imported ${parsed.data.features.length} feature${
          parsed.data.features.length === 1 ? '' : 's'
        } from ${file.name}.`,
      );
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Unable to parse file.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const createTour = () => {
    const title = newTourName.trim() || `3D Tour ${tours.length + 1}`;
    const snap = onCaptureCurrentStop();
    const tour: CameraTour = {
      id: `tour-${Date.now()}`,
      name: title,
      stops: [
        {
          id: `stop-${Date.now()}`,
          label: 'Opening View',
          ...snap,
          durationSec: 4,
        },
      ],
      createdAt: new Date().toISOString(),
    };
    const next = [tour, ...tours];
    onToursChange(next);
    setExpandedTourId(tour.id);
    setNewTourName('');
  };

  const addStopToTour = (tourId: string) => {
    const snap = onCaptureCurrentStop();
    onToursChange(
      tours.map((t) =>
        t.id === tourId
          ? {
              ...t,
              stops: [
                ...t.stops,
                {
                  id: `stop-${Date.now()}`,
                  label: `Stop ${t.stops.length + 1}`,
                  ...snap,
                  durationSec: 4,
                },
              ],
            }
          : t,
      ),
    );
  };

  const updateStop = (tourId: string, stopId: string, patch: Partial<TourStop>) => {
    onToursChange(
      tours.map((t) =>
        t.id === tourId
          ? {
              ...t,
              stops: t.stops.map((s) => (s.id === stopId ? { ...s, ...patch } : s)),
            }
          : t,
      ),
    );
  };

  const moveStop = (tourId: string, idx: number, dir: -1 | 1) => {
    onToursChange(
      tours.map((t) => {
        if (t.id !== tourId) return t;
        const target = idx + dir;
        if (target < 0 || target >= t.stops.length) return t;
        const stops = [...t.stops];
        const [item] = stops.splice(idx, 1);
        stops.splice(target, 0, item);
        return { ...t, stops };
      }),
    );
  };

  const removeStop = (tourId: string, stopId: string) => {
    onToursChange(
      tours.map((t) =>
        t.id === tourId
          ? { ...t, stops: t.stops.filter((s) => s.id !== stopId) }
          : t,
      ),
    );
  };

  const deleteTour = (tourId: string) => {
    if (activeTourId === tourId) onStopTour();
    onToursChange(tours.filter((t) => t.id !== tourId));
  };

  return (
    <div className="space-y-4">
      {/* Sub-navigation switcher */}
      <div className="grid grid-cols-3 gap-1 rounded-xl border border-white/10 bg-slate-900/70 p-1">
        {(
          [
            { id: 'saved', label: 'Saved' },
            { id: 'tours', label: `Tours${tours.length ? ` (${tours.length})` : ''}` },
            { id: 'io', label: 'Import' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            onClick={() => setSection(tab.id)}
            className={`rounded-lg py-1.5 text-[11px] font-medium transition ${
              section === tab.id
                ? 'bg-purple-600 text-white'
                : 'text-slate-300 hover:bg-white/5 hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* SAVED PLACES & ROUTES */}
      {section === 'saved' && (
        <>
          {!isSignedIn ? (
            <div className="rounded-xl border border-white/10 bg-white/[0.03] p-5 text-center">
              <MapPin className="mx-auto h-6 w-6 text-purple-400" />
              <h3 className="mt-2 text-sm font-semibold text-white">Your Saved Atlas</h3>
              <p className="mt-1 text-xs text-slate-400">
                Sign in with Google to save custom markers and routes across devices in PostgreSQL.
              </p>
              <button
                onClick={onSignIn}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-4 py-2 text-xs font-semibold text-white hover:bg-purple-500"
              >
                <LogIn className="h-3.5 w-3.5" />
                Sign in with Google
              </button>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Custom Markers */}
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-300">
                    Saved Markers ({markers.length})
                  </span>
                  {markers.length > 0 && (
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => exportMarkersToGeoJSON(markers)}
                        className="rounded border border-purple-500/25 bg-purple-500/10 px-1.5 py-0.5 text-[9px] font-semibold text-purple-200 hover:bg-purple-500/25"
                      >
                        GeoJSON
                      </button>
                      <button
                        onClick={() => exportMarkersToKML(markers)}
                        className="rounded border border-purple-500/25 bg-purple-500/10 px-1.5 py-0.5 text-[9px] font-semibold text-purple-200 hover:bg-purple-500/25"
                      >
                        KML
                      </button>
                      <button
                        onClick={() => exportMarkersToGPX(markers)}
                        className="rounded border border-purple-500/25 bg-purple-500/10 px-1.5 py-0.5 text-[9px] font-semibold text-purple-200 hover:bg-purple-500/25"
                      >
                        GPX
                      </button>
                    </div>
                  )}
                </div>
                {markers.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Click anywhere on Earth or inspect a building to save a custom pin.
                  </p>
                ) : (
                  <div className="divide-y divide-white/10 border-t border-white/10">
                    {markers.map((m) => (
                      <div key={m.id} className="flex items-start justify-between gap-2 py-2.5">
                        <button onClick={() => onSelectMarker(m)} className="min-w-0 flex-1 text-left">
                          <div className="flex items-center gap-2">
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: m.color || '#a855f7' }}
                            />
                            <span className="truncate text-sm font-medium text-white">{m.title}</span>
                          </div>
                          <div className="mt-0.5 pl-4 font-mono text-[10px] tabular-nums text-slate-400">
                            {formatCoordDecimal(m.lat, m.lng)}
                            {m.elevationM !== null ? ` · ${Math.round(m.elevationM)} m` : ''}
                          </div>
                        </button>
                        <button
                          onClick={() => onDeleteMarker(m.id)}
                          aria-label={`Delete ${m.title}`}
                          className="rounded p-1.5 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Saved Routes */}
              <div className="border-t border-white/10 pt-4">
                <div className="mb-2 text-xs font-medium text-slate-300">
                  Saved Routes ({savedRoutes.length})
                </div>
                {savedRoutes.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Compute directions in the Route tab and save them for instant recall.
                  </p>
                ) : (
                  <div className="divide-y divide-white/10 border-t border-white/10">
                    {savedRoutes.map((r) => (
                      <div key={r.id} className="flex items-start justify-between gap-2 py-2.5">
                        <button onClick={() => onLoadRoute(r)} className="min-w-0 flex-1 text-left">
                          <div className="flex items-center gap-1.5">
                            <Route className="h-3.5 w-3.5 shrink-0 text-purple-400" />
                            <span className="truncate text-sm font-medium text-white">{r.name}</span>
                          </div>
                          <div className="mt-0.5 pl-5 font-mono text-[10px] tabular-nums text-slate-400">
                            {r.mode} · {formatDistance(r.distanceM)} · {formatDuration(r.durationS)}
                          </div>
                        </button>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            onClick={() => exportSavedRoute(r, 'gpx')}
                            title="Export route as GPX"
                            className="rounded p-1.5 text-purple-300 hover:bg-purple-500/20"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => onDeleteRoute(r.id)}
                            aria-label={`Delete route ${r.name}`}
                            className="rounded p-1.5 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* CUSTOM 3D FLYOVER TOURS */}
      {section === 'tours' && (
        <div className="space-y-4">
          <div className="space-y-2 rounded-xl border border-purple-500/25 bg-purple-950/20 p-3">
            <div className="text-xs font-medium text-purple-200">Create 3D Flyover Tour</div>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={newTourName}
                onChange={(e) => setNewTourName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') createTour();
                }}
                placeholder="Tour name (e.g. Tokyo Skyline)…"
                className="min-w-0 flex-1 rounded-lg border border-white/15 bg-slate-900/90 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-purple-400 focus:outline-none"
              />
              <button
                onClick={createTour}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-purple-500"
              >
                <Plus className="h-3.5 w-3.5" />
                New
              </button>
            </div>
            <p className="text-[10px] text-slate-400">
              Saves your current camera position, tilt &amp; heading as stop 1. Tours are stored locally in your browser.
            </p>
          </div>

          {tours.length === 0 ? (
            <p className="text-center text-xs text-slate-500">
              No custom tours yet. Frame a view on Earth and press New.
            </p>
          ) : (
            <div className="space-y-2.5">
              {tours.map((tour) => {
                const isPlaying = activeTourId === tour.id;
                const isExpanded = expandedTourId === tour.id;
                return (
                  <div
                    key={tour.id}
                    className={`rounded-xl border transition ${
                      isPlaying
                        ? 'border-fuchsia-400/70 bg-fuchsia-950/25'
                        : 'border-white/10 bg-white/[0.03]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 p-2.5">
                      <button
                        onClick={() => setExpandedTourId(isExpanded ? null : tour.id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="truncate text-xs font-semibold text-white">{tour.name}</div>
                        <div className="text-[10px] text-slate-400">
                          {tour.stops.length} stop{tour.stops.length === 1 ? '' : 's'}
                        </div>
                      </button>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          onClick={() => (isPlaying ? onStopTour() : onPlayTour(tour))}
                          disabled={tour.stops.length === 0}
                          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[10px] font-semibold transition ${
                            isPlaying
                              ? 'bg-fuchsia-600 text-white hover:bg-fuchsia-500'
                              : 'bg-purple-600 text-white hover:bg-purple-500'
                          } disabled:opacity-40`}
                        >
                          {isPlaying ? (
                            <>
                              <Square className="h-2.5 w-2.5 fill-current" /> Stop
                            </>
                          ) : (
                            <>
                              <Play className="h-2.5 w-2.5 fill-current" /> Play
                            </>
                          )}
                        </button>
                        <button
                          onClick={() => deleteTour(tour.id)}
                          aria-label={`Delete tour ${tour.name}`}
                          className="rounded p-1.5 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="space-y-2 border-t border-white/10 p-2.5">
                        {tour.stops.map((stop, idx) => (
                          <div
                            key={stop.id}
                            className="space-y-1.5 rounded-lg border border-white/10 bg-slate-900/60 p-2"
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-purple-600 font-mono text-[9px] font-bold text-white">
                                {idx + 1}
                              </span>
                              <input
                                type="text"
                                value={stop.label}
                                onChange={(e) => updateStop(tour.id, stop.id, { label: e.target.value })}
                                className="min-w-0 flex-1 rounded border border-transparent bg-transparent px-1 py-0.5 text-xs text-white focus:border-purple-500/50 focus:bg-slate-950 focus:outline-none"
                              />
                              <button
                                onClick={() => onPreviewStop(stop)}
                                title="Fly to stop"
                                className="rounded p-1 text-purple-300 hover:bg-purple-500/20"
                              >
                                <Focus className="h-3 w-3" />
                              </button>
                              <button
                                onClick={() => moveStop(tour.id, idx, -1)}
                                disabled={idx === 0}
                                className="rounded p-0.5 text-slate-400 hover:text-white disabled:opacity-30"
                              >
                                <ArrowUp className="h-3 w-3" />
                              </button>
                              <button
                                onClick={() => moveStop(tour.id, idx, 1)}
                                disabled={idx === tour.stops.length - 1}
                                className="rounded p-0.5 text-slate-400 hover:text-white disabled:opacity-30"
                              >
                                <ArrowDown className="h-3 w-3" />
                              </button>
                              <button
                                onClick={() => removeStop(tour.id, stop.id)}
                                className="rounded p-0.5 text-slate-400 hover:text-rose-300"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                            <div className="flex items-center justify-between gap-2 pl-5 text-[10px] text-slate-400">
                              <span className="font-mono tabular-nums">
                                z{stop.zoom.toFixed(1)} · tilt {Math.round(stop.pitch)}°
                              </span>
                              <label className="flex items-center gap-1">
                                <span>Stay</span>
                                <input
                                  type="number"
                                  min={2}
                                  max={15}
                                  value={stop.durationSec}
                                  onChange={(e) =>
                                    updateStop(tour.id, stop.id, {
                                      durationSec: Math.max(2, Math.min(15, Number(e.target.value) || 4)),
                                    })
                                  }
                                  className="w-10 rounded border border-white/15 bg-slate-950 px-1 py-0.5 text-center font-mono text-[10px] text-white"
                                />
                                <span>s</span>
                              </label>
                            </div>
                          </div>
                        ))}
                        <button
                          onClick={() => addStopToTour(tour.id)}
                          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-purple-500/40 bg-purple-500/10 py-1.5 text-[11px] font-medium text-purple-200 hover:bg-purple-500/20"
                        >
                          <Camera className="h-3.5 w-3.5" />
                          Capture Current View as Stop
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* KML / GEOJSON / GPX IMPORT & EXPORT */}
      {section === 'io' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-dashed border-purple-500/40 bg-purple-950/20 p-4 text-center">
            <FileUp className="mx-auto h-6 w-6 text-fuchsia-300" />
            <div className="mt-2 text-xs font-semibold text-white">Import Geographic File</div>
            <p className="mt-1 text-[11px] text-slate-400">
              Load <strong>.geojson</strong>, <strong>.kml</strong>, or <strong>.gpx</strong> tracks, shapes &amp; waypoints directly onto Earth.
            </p>
            <input
              ref={fileInputRef}
              type="file"
              accept=".geojson,.json,.kml,.gpx,application/geo+json,application/vnd.google-earth.kml+xml,application/gpx+xml"
              onChange={(e) => handleFileImport(e.target.files?.[0])}
              className="hidden"
            />
            <button
              onClick={() => fileInputRef.current?.click()}
              className="mt-3 rounded-lg bg-purple-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-purple-500"
            >
              Choose File
            </button>
            {importMsg && <p className="mt-2 text-[11px] text-emerald-300">{importMsg}</p>}
            {importError && <p className="mt-2 text-[11px] text-rose-300">{importError}</p>}
          </div>

          {importedGeo.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-medium text-slate-300">
                Active Imported Layers ({importedGeo.length})
              </div>
              <div className="divide-y divide-white/10 rounded-xl border border-white/10 bg-white/[0.03] px-3">
                {importedGeo.map((layer) => (
                  <div key={layer.id} className="flex items-center justify-between gap-2 py-2.5">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium text-white">{layer.name}</div>
                      <div className="font-mono text-[10px] uppercase text-fuchsia-300">
                        {layer.format} · {layer.data.features.length} features
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        onClick={() => onFitGeoLayer(layer)}
                        title="Zoom to layer"
                        className="rounded p-1.5 text-purple-300 hover:bg-purple-500/20"
                      >
                        <Focus className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => onRemoveGeoLayer(layer.id)}
                        title="Remove layer"
                        className="rounded p-1.5 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Quick Export Section */}
          <div className="space-y-2 border-t border-white/10 pt-3">
            <div className="text-xs font-medium text-slate-300">Export Data</div>
            <div className="grid grid-cols-1 gap-1.5">
              <button
                onClick={() => exportMarkersToGeoJSON(markers)}
                disabled={markers.length === 0}
                className="flex items-center justify-between rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-40"
              >
                <span>Saved Markers (GeoJSON)</span>
                <Download className="h-3.5 w-3.5 text-purple-400" />
              </button>
              <button
                onClick={() => exportMarkersToKML(markers)}
                disabled={markers.length === 0}
                className="flex items-center justify-between rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-40"
              >
                <span>Saved Markers (KML)</span>
                <Download className="h-3.5 w-3.5 text-purple-400" />
              </button>
              <button
                onClick={() => exportHistoryToGPX(historyPoints)}
                disabled={historyPoints.length === 0}
                className="flex items-center justify-between rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-40"
              >
                <span>GPS History Trail (GPX)</span>
                <Download className="h-3.5 w-3.5 text-purple-400" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
