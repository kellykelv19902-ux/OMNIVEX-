/// <reference types="google.maps" />
import { useEffect, useRef, useState } from 'react';
import { APIProvider, useMapsLibrary } from '@vis.gl/react-google-maps';
import { Map as MapLibreMap, type GeoJSONSource, type MapLayerMouseEvent } from 'maplibre-gl';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  ChevronLeft,
  ChevronRight,
  Compass,
  ExternalLink,
  Layers,
  MapPin,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { StreetImageryItem, StreetImageryResponse } from '../types/geo.ts';
import { buildStreetMiniMapStyle } from '../map/mapStyles.ts';
import { formatCoordDecimal, formatDistance } from '../utils/geoMath.ts';

interface StreetLevelViewerProps {
  locationLabel: string;
  lat: number;
  lng: number;
  loading: boolean;
  data: StreetImageryResponse | null;
  googleMapsApiKey?: string;
  onExpandRadius: (radiusM: number) => void;
  onFocusItem: (item: StreetImageryItem) => void;
  onClose: () => void;
}

function GoogleStreetViewCanvas({
  lat,
  lng,
  onFallbackToPhotos,
}: {
  lat: number;
  lng: number;
  onFallbackToPhotos: () => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const streetViewLib = useMapsLibrary('streetView');
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading');

  useEffect(() => {
    if (!streetViewLib || !containerRef.current) return;
    let cancelled = false;
    setStatus('loading');
    const svService = new streetViewLib.StreetViewService();
    const target = { lat, lng };

    svService.getPanorama(
      {
        location: target,
        radius: 150,
        source: google.maps.StreetViewSource.DEFAULT,
      },
      (result, svStatus) => {
        if (cancelled || !containerRef.current) return;
        if (svStatus === google.maps.StreetViewStatus.OK && result?.location?.pano) {
          setStatus('ready');
          new streetViewLib.StreetViewPanorama(containerRef.current, {
            pano: result.location.pano,
            pov: { heading: 0, pitch: 0 },
            zoom: 1,
            addressControl: true,
            linksControl: true,
            panControl: true,
            enableCloseButton: false,
            fullscreenControl: false,
          });
        } else {
          setStatus('unavailable');
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [streetViewLib, lat, lng]);

  return (
    <div className="relative h-full w-full bg-[#05030b]">
      <div ref={containerRef} className="h-full w-full" />
      {status === 'loading' && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-[#05030b]/85">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-purple-500 border-t-transparent" />
          <p className="mt-3 text-xs text-slate-300">Checking Google Street View coverage…</p>
        </div>
      )}
      {status === 'unavailable' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#05030b] px-6 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full border border-purple-500/30 bg-purple-500/10 text-purple-300">
            <MapPin className="h-5 w-5" />
          </div>
          <h3 className="mt-3 text-base font-semibold text-white">
            No Google Street View Coverage Here
          </h3>
          <p className="mt-1.5 max-w-sm text-xs text-slate-400">
            Street View imagery is not available within 150 m of these coordinates. Switch to Street Photos to inspect nearby Wikimedia or Mapillary imagery.
          </p>
          <button
            onClick={onFallbackToPhotos}
            className="mt-4 rounded-lg bg-purple-600 px-4 py-2 text-xs font-semibold text-white hover:bg-purple-500"
          >
            Open Street Photos
          </button>
        </div>
      )}
    </div>
  );
}

function compassLabel(deg: number): string {
  const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  return dirs[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
}

export default function StreetLevelViewer({
  locationLabel,
  lat,
  lng,
  loading,
  data,
  googleMapsApiKey,
  onExpandRadius,
  onFocusItem,
  onClose,
}: StreetLevelViewerProps) {
  const [sourceTab, setSourceTab] = useState<'google-sv' | 'photos'>(
    googleMapsApiKey ? 'google-sv' : 'photos',
  );
  const [activeIndex, setActiveIndex] = useState(0);
  const [viewMode, setViewMode] = useState<'split' | 'pip'>('split');
  const [miniStyleMode, setMiniStyleMode] = useState<'cyan' | 'satellite'>('cyan');
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [brightness, setBrightness] = useState(100);
  const [playing, setPlaying] = useState(false);
  const [playSpeed, setPlaySpeed] = useState<1 | 2 | 4>(1);
  const [showSettings, setShowSettings] = useState(false);
  const [showCoverage, setShowCoverage] = useState(true);
  const [imgFailed, setImgFailed] = useState(false);

  const miniMapContainerRef = useRef<HTMLDivElement | null>(null);
  const miniMapRef = useRef<MapLibreMap | null>(null);
  const miniReadyRef = useRef(false);
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({ active: false, startX: 0, startY: 0, origX: 0, origY: 0 });

  const items = data?.items ?? [];
  const activeItem = items[activeIndex] ?? null;

  useEffect(() => {
    setActiveIndex(0);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setImgFailed(false);
    setPlaying(false);
  }, [data]);

  // Auto-play sequence timer
  useEffect(() => {
    if (!playing || items.length < 2) return;
    const ms = Math.round(2800 / playSpeed);
    const id = setInterval(() => {
      setActiveIndex((prev) => {
        const next = (prev + 1) % items.length;
        setZoom(1);
        setPan({ x: 0, y: 0 });
        setImgFailed(false);
        if (items[next]) onFocusItem(items[next]);
        return next;
      });
    }, ms);
    return () => clearInterval(id);
  }, [playing, playSpeed, items, onFocusItem]);

  const selectIndex = (idx: number) => {
    if (items.length === 0) return;
    const next = (idx + items.length) % items.length;
    setActiveIndex(next);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setImgFailed(false);
    if (items[next]) onFocusItem(items[next]);
  };

  // Compute simulated heading offset as user pans horizontally
  const baseHeading = activeItem?.compassAngle ?? 0;
  const headingDeg = (((baseHeading - pan.x * 0.28) % 360) + 360) % 360;

  // Initialize synchronized MapLibre 2D Mini-Map / Split-Screen Map
  useEffect(() => {
    if (!miniMapContainerRef.current) return;
    const map = new MapLibreMap({
      container: miniMapContainerRef.current,
      style: buildStreetMiniMapStyle(miniStyleMode),
      center: [activeItem?.lng ?? lng, activeItem?.lat ?? lat],
      zoom: 15.2,
      attributionControl: false,
    });
    miniMapRef.current = map;

    const addOverlayLayers = () => {
      miniReadyRef.current = true;
      if (!map.getSource('mini-items')) {
        map.addSource('mini-items', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      }
      if (!map.getSource('mini-active')) {
        map.addSource('mini-active', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      }
      if (!map.getLayer('mini-seq-line')) {
        map.addLayer({
          id: 'mini-seq-line',
          type: 'line',
          source: 'mini-items',
          filter: ['==', ['geometry-type'], 'LineString'],
          paint: {
            'line-color': '#a855f7',
            'line-width': 2.5,
            'line-opacity': 0.75,
          },
        });
      }
      if (!map.getLayer('mini-dots')) {
        map.addLayer({
          id: 'mini-dots',
          type: 'circle',
          source: 'mini-items',
          filter: ['==', ['geometry-type'], 'Point'],
          paint: {
            'circle-radius': 6.5,
            'circle-color': '#22c55e',
            'circle-stroke-color': '#090414',
            'circle-stroke-width': 2,
          },
        });
      }
      if (!map.getLayer('mini-active-halo')) {
        map.addLayer({
          id: 'mini-active-halo',
          type: 'circle',
          source: 'mini-active',
          paint: {
            'circle-radius': 15,
            'circle-color': '#a855f7',
            'circle-opacity': 0.35,
          },
        });
      }
      if (!map.getLayer('mini-active-dot')) {
        map.addLayer({
          id: 'mini-active-dot',
          type: 'circle',
          source: 'mini-active',
          paint: {
            'circle-radius': 8,
            'circle-color': '#f97316',
            'circle-stroke-color': '#ffffff',
            'circle-stroke-width': 2.5,
          },
        });
      }
    };

    map.on('style.load', addOverlayLayers);

    map.on('click', 'mini-dots', (e: MapLayerMouseEvent) => {
      const idx = e.features?.[0]?.properties?.['idx'];
      if (typeof idx === 'number') {
        selectIndex(idx);
      }
    });
    map.on('mouseenter', 'mini-dots', () => {
      map.getCanvas().style.cursor = 'pointer';
    });
    map.on('mouseleave', 'mini-dots', () => {
      map.getCanvas().style.cursor = '';
    });

    return () => {
      miniReadyRef.current = false;
      map.remove();
      miniMapRef.current = null;
    };
  }, [miniStyleMode, sourceTab]);

  // Resize mini-map cleanly when toggling Split <-> PiP mode
  useEffect(() => {
    const map = miniMapRef.current;
    if (!map) return;
    const t = setTimeout(() => map.resize(), 80);
    return () => clearTimeout(t);
  }, [viewMode]);

  // Sync viewpoint dots & active marker on the mini-map
  useEffect(() => {
    const map = miniMapRef.current;
    if (!map || !miniReadyRef.current) return;
    const itemsSrc = map.getSource('mini-items') as GeoJSONSource | undefined;
    const activeSrc = map.getSource('mini-active') as GeoJSONSource | undefined;

    if (itemsSrc) {
      const features: Array<{
        type: 'Feature';
        properties: Record<string, unknown>;
        geometry: { type: 'Point'; coordinates: number[] } | { type: 'LineString'; coordinates: number[][] };
      }> = showCoverage
        ? items.map((item, idx) => ({
            type: 'Feature',
            properties: { idx, title: item.title },
            geometry: { type: 'Point', coordinates: [item.lng, item.lat] },
          }))
        : [];
      if (showCoverage && items.length >= 2) {
        features.unshift({
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: items.map((it) => [it.lng, it.lat]),
          },
        });
      }
      itemsSrc.setData({ type: 'FeatureCollection', features });
    }

    if (activeSrc) {
      activeSrc.setData({
        type: 'FeatureCollection',
        features: activeItem
          ? [
              {
                type: 'Feature',
                properties: {},
                geometry: { type: 'Point', coordinates: [activeItem.lng, activeItem.lat] },
              },
            ]
          : [
              {
                type: 'Feature',
                properties: {},
                geometry: { type: 'Point', coordinates: [lng, lat] },
              },
            ],
      });
    }

    if (activeItem) {
      map.easeTo({ center: [activeItem.lng, activeItem.lat], duration: 500 });
    } else {
      map.easeTo({ center: [lng, lat], duration: 500 });
    }
  }, [items, activeItem, activeIndex, showCoverage, lat, lng, miniStyleMode]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setPan({
      x: Math.max(-440, Math.min(440, dragRef.current.origX + dx)),
      y: Math.max(-220, Math.min(220, dragRef.current.origY + dy)),
    });
  };

  const handlePointerUp = () => {
    dragRef.current.active = false;
  };

  const handleWheelZoom = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.2 : -0.2;
    setZoom((z) => Math.max(1, Math.min(3.5, +(z + delta).toFixed(2))));
  };

  const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#05030b]">
      {/* Top Floating Street Studio Header */}
      <header className="flex items-center justify-between gap-3 border-b border-white/10 bg-[#080b12]/95 px-4 py-2.5 backdrop-blur-md">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[11px] text-slate-400">
            <Camera className="h-3.5 w-3.5 shrink-0 text-purple-400" />
            <span className="truncate font-medium text-slate-300">
              {data?.providerUsed === 'mapillary'
                ? 'Mapillary Street Sequence'
                : data?.providerUsed === 'wikimedia'
                  ? 'Wikimedia Commons Ground View'
                  : 'Street-Level Studio'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="truncate font-mono tabular-nums">{formatCoordDecimal(lat, lng)}</span>
            <span className="hidden sm:inline" aria-hidden="true">·</span>
            <span className="hidden font-mono tabular-nums text-purple-300 sm:inline">Live {nowTime}</span>
          </div>
          <h2 className="truncate font-[family-name:var(--font-display)] text-sm font-semibold tracking-wide text-white">{locationLabel}</h2>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {/* Interactive Google Street View vs Wikimedia/Mapillary Photos */}
          {googleMapsApiKey && (
            <div className="flex items-center rounded-lg border border-purple-500/30 bg-purple-950/40 p-0.5">
              <button
                onClick={() => setSourceTab('google-sv')}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition whitespace-nowrap ${
                  sourceTab === 'google-sv'
                    ? 'bg-purple-600 text-white'
                    : 'text-purple-200 hover:bg-white/10'
                }`}
              >
                Street View
              </button>
              <button
                onClick={() => setSourceTab('photos')}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition whitespace-nowrap ${
                  sourceTab === 'photos'
                    ? 'bg-purple-600 text-white'
                    : 'text-purple-200 hover:bg-white/10'
                }`}
              >
                Photos
              </button>
            </div>
          )}

          {/* Split / Full PiP Toggle */}
          <button
            onClick={() => setViewMode((m) => (m === 'split' ? 'pip' : 'split'))}
            className="hidden items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-white/10 sm:inline-flex whitespace-nowrap"
          >
            {viewMode === 'split' ? (
              <>
                <Maximize2 className="h-3.5 w-3.5 text-purple-400" />
                Full View
              </>
            ) : (
              <>
                <Minimize2 className="h-3.5 w-3.5 text-purple-400" />
                Split Map
              </>
            )}
          </button>

          {/* Settings Drawer Toggle */}
          <button
            onClick={() => setShowSettings((s) => !s)}
            aria-label="Street view settings"
            className={`rounded-lg border p-1.5 transition ${
              showSettings
                ? 'border-purple-500 bg-purple-500/20 text-purple-300'
                : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" />
          </button>

          {/* Return to Satellite Globe */}
          <button
            onClick={onClose}
            className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-purple-500 whitespace-nowrap"
          >
            <X className="h-3.5 w-3.5" />
            Return to Earth
          </button>
        </div>
      </header>

      {/* Main Split or Full-View Workspace */}
      {sourceTab === 'google-sv' && googleMapsApiKey ? (
        <div className="relative flex-1 overflow-hidden">
          <APIProvider apiKey={googleMapsApiKey} version="beta">
            <GoogleStreetViewCanvas
              lat={lat}
              lng={lng}
              onFallbackToPhotos={() => setSourceTab('photos')}
            />
          </APIProvider>
        </div>
      ) : (
      <>
      <div className="relative flex flex-1 flex-col overflow-hidden">
        {/* Top / Full Street-Level Viewport */}
        <div
          className={`relative flex w-full items-center justify-center overflow-hidden bg-black ${
            viewMode === 'split' ? 'h-[54%] border-b border-white/15' : 'h-full'
          }`}
        >
          {loading ? (
            <div className="text-center">
              <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-purple-500 border-t-transparent" />
              <p className="mt-3 text-xs text-slate-300">
                Checking licensed street-level imagery providers…
              </p>
            </div>
          ) : !data?.available || !activeItem ? (
            <div className="max-w-md px-6 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-400">
                <MapPin className="h-5 w-5" />
              </div>
              <h3 className="mt-3 text-base font-semibold text-white">
                No Licensed Street Imagery Available
              </h3>
              <p className="mt-1.5 text-xs text-slate-400">
                {data?.note ||
                  'No verified street-level or landmark photographs exist near these coordinates.'}
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {(data?.radiusM ?? 5000) < 10000 && (
                  <button
                    onClick={() => onExpandRadius(10000)}
                    className="rounded-lg bg-purple-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-purple-500"
                  >
                    Expand Search to 10 km
                  </button>
                )}
                <button
                  onClick={onClose}
                  className="rounded-lg border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-medium text-white hover:bg-white/15"
                >
                  Return to Map
                </button>
              </div>
            </div>
          ) : (
            <>
              <div
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                onWheel={handleWheelZoom}
                className="relative flex h-full w-full cursor-grab items-center justify-center overflow-hidden active:cursor-grabbing"
              >
                {imgFailed ? (
                  <div className="flex max-w-sm flex-col items-center rounded-xl border border-white/10 bg-slate-900 p-5 text-center">
                    <Camera className="h-7 w-7 text-slate-500" />
                    <p className="mt-2 text-xs text-slate-300">
                      This viewpoint could not be loaded from its external provider.
                    </p>
                    {/^https?:\/\//i.test(activeItem.sourceUrl) && (
                      <a
                        href={activeItem.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-2.5 inline-flex items-center gap-1 text-xs font-medium text-purple-400 hover:text-purple-300"
                      >
                        Open original source <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                ) : (
                  <img
                    src={activeItem.imageUrl}
                    alt={activeItem.title}
                    referrerPolicy="no-referrer"
                    draggable={false}
                    onError={() => setImgFailed(true)}
                    style={{
                      transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                      filter: `brightness(${brightness}%)`,
                      transition: dragRef.current.active ? 'none' : 'transform 180ms ease-out',
                    }}
                    className="max-h-full max-w-full select-none object-contain"
                  />
                )}
              </div>

              {/* Left / Right Viewpoint Stepper Arrows */}
              {items.length > 1 && (
                <>
                  <button
                    onClick={() => selectIndex(activeIndex - 1)}
                    aria-label="Previous viewpoint"
                    className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full border border-white/15 bg-black/70 p-2 text-white backdrop-blur transition hover:bg-purple-600"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                  <button
                    onClick={() => selectIndex(activeIndex + 1)}
                    aria-label="Next viewpoint"
                    className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full border border-white/15 bg-black/70 p-2 text-white backdrop-blur transition hover:bg-purple-600"
                  >
                    <ChevronRight className="h-5 w-5" />
                  </button>
                </>
              )}

              {/* Compass & Heading Telemetry Pill (bottom-center of photo) */}
              <div className="tn-glass pointer-events-none absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-xl px-3 py-1.5 text-[11px]">
                <Compass
                  className="h-3.5 w-3.5 text-emerald-400 transition-transform"
                  style={{ transform: `rotate(${-headingDeg}deg)` }}
                />
                <span className="font-mono font-semibold tabular-nums text-white">
                  {compassLabel(headingDeg)} · {Math.round(headingDeg)}°
                </span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span className="font-mono tabular-nums text-slate-300">
                  {formatDistance(activeItem.distanceM)}
                </span>
              </div>

              {/* Compact Photo Zoom Controls (top-left of photo) */}
              <div className="tn-glass absolute left-3 top-3 flex items-center gap-0.5 rounded-xl p-1">
                <button
                  onClick={() => setZoom((z) => Math.max(1, +(z - 0.35).toFixed(2)))}
                  aria-label="Zoom out photo"
                  className="rounded-lg p-1.5 text-slate-200 hover:bg-white/10"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="min-w-[2.6rem] text-center font-mono text-[11px] tabular-nums text-slate-300">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  onClick={() => setZoom((z) => Math.min(3.5, +(z + 0.35).toFixed(2)))}
                  aria-label="Zoom in photo"
                  className="rounded-lg p-1.5 text-slate-200 hover:bg-white/10"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={() => {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  }}
                  aria-label="Reset pan and zoom"
                  className="rounded-lg p-1.5 text-slate-200 hover:bg-white/10"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              </div>
            </>
          )}

          {/* Collapsible Floating Street Settings Drawer (Right Edge) */}
          {showSettings && (
            <div className="tn-glass-strong absolute right-3 top-3 z-20 w-64 space-y-3 rounded-2xl p-4 shadow-2xl">
              <div className="flex items-center justify-between text-xs font-semibold text-white">
                <span>View Settings</span>
                <button onClick={() => setShowSettings(false)} className="text-slate-400 hover:text-white">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div>
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>Image Brightness</span>
                  <span className="font-mono tabular-nums text-purple-300">{brightness}%</span>
                </div>
                <input
                  type="range"
                  min={60}
                  max={160}
                  value={brightness}
                  onChange={(e) => setBrightness(Number(e.target.value))}
                  className="tn-slider mt-1.5 w-full"
                />
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-300">Show Coverage Dots</span>
                <button
                  onClick={() => setShowCoverage((v) => !v)}
                  className={`relative h-5 w-9 rounded-full border transition ${
                    showCoverage ? 'border-purple-500 bg-purple-600' : 'border-white/15 bg-slate-800'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 h-3.5 w-3.5 rounded-full bg-white transition-transform ${
                      showCoverage ? 'translate-x-4' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-300">Mini-Map Style</span>
                <button
                  onClick={() => setMiniStyleMode((m) => (m === 'cyan' ? 'satellite' : 'cyan'))}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2 py-1 text-[11px] text-purple-300 hover:bg-white/10"
                >
                  <Layers className="h-3 w-3" />
                  {miniStyleMode === 'cyan' ? 'Cyan Grid' : 'Satellite'}
                </button>
              </div>
              <div className="space-y-1 border-t border-white/10 pt-2">
                <div className="text-[11px] text-slate-400">Search Radius</div>
                <div className="grid grid-cols-3 gap-1">
                  {[1500, 5000, 10000].map((r) => (
                    <button
                      key={r}
                      onClick={() => onExpandRadius(r)}
                      className={`rounded-lg py-1 font-mono text-[11px] transition ${
                        (data?.radiusM ?? 5000) === r
                          ? 'bg-purple-600 text-white'
                          : 'border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      {r >= 10000 ? '10 km' : `${(r / 1000).toFixed(1)} km`}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Synchronized Interactive 2D Street Map (Split Bottom Half OR PiP Mini-Map) */}
        <div
          className={
            viewMode === 'split'
              ? 'relative h-[46%] w-full bg-[#05080f]'
              : 'tn-glass-strong absolute bottom-20 left-3 z-20 h-44 w-60 overflow-hidden rounded-2xl shadow-2xl sm:h-48 sm:w-72'
          }
        >
          <div ref={miniMapContainerRef} className="h-full w-full" />

          {/* Mini-map mode & expand overlay buttons */}
          <div className="absolute right-2.5 top-2.5 flex items-center gap-1.5">
            <button
              onClick={() => setMiniStyleMode((m) => (m === 'cyan' ? 'satellite' : 'cyan'))}
              className="tn-glass rounded-lg px-2 py-1 text-[10px] font-medium text-fuchsia-300 hover:text-white"
            >
              {miniStyleMode === 'cyan' ? 'Satellite' : 'Cyan Map'}
            </button>
            <button
              onClick={() => setViewMode((m) => (m === 'split' ? 'pip' : 'split'))}
              title={viewMode === 'split' ? 'Collapse to mini-map' : 'Expand split-screen map'}
              className="tn-glass rounded-lg p-1 text-slate-200 hover:text-white"
            >
              {viewMode === 'split' ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
            </button>
          </div>

          {/* Mini-map legend */}
          <div className="tn-glass pointer-events-none absolute bottom-2.5 left-2.5 flex items-center gap-2 rounded-lg px-2 py-1 text-[10px] text-slate-300">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              Viewpoints
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-orange-500" />
              Active
            </span>
          </div>
        </div>
      </div>

      {/* Bottom Transport & Camera Orientation Deck */}
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-[#080b12]/95 px-4 py-2 text-xs">
        {/* Attribution & Active Title */}
        <div className="min-w-0 max-w-xs truncate">
          {activeItem ? (
            <div className="flex items-center gap-2 truncate">
              <span className="truncate font-medium text-white">{activeItem.title}</span>
              {/^https?:\/\//i.test(activeItem.sourceUrl) && (
                <a
                  href={activeItem.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="shrink-0 text-purple-400 hover:text-purple-300"
                  title="View image attribution"
                >
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          ) : (
            <span className="text-slate-500">No active viewpoint</span>
          )}
          {activeItem && (
            <div className="truncate text-[10px] text-slate-400">
              {activeItem.author} · {activeItem.license}
              {activeItem.capturedAt ? ` · ${activeItem.capturedAt}` : ''}
            </div>
          )}
        </div>

        {/* Playback Transport Controls */}
        {items.length > 0 && (
          <div className="flex items-center gap-1.5">
            <div className="flex items-center gap-0.5 rounded-xl border border-white/10 bg-white/5 p-0.5">
              {([1, 2, 4] as const).map((s) => (
                <button
                  key={s}
                  onClick={() => setPlaySpeed(s)}
                  className={`rounded-lg px-2 py-1 font-mono text-[10px] transition ${
                    playSpeed === s ? 'bg-purple-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {s}x
                </button>
              ))}
            </div>
            <button
              onClick={() => selectIndex(activeIndex - 1)}
              aria-label="Previous"
              className="rounded-lg border border-white/10 bg-white/5 p-1.5 text-slate-200 hover:bg-white/10"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => setPlaying((p) => !p)}
              aria-label={playing ? 'Pause sequence' : 'Play sequence'}
              className="rounded-lg bg-purple-600 p-1.5 text-white hover:bg-purple-500"
            >
              {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            </button>
            <button
              onClick={() => selectIndex(activeIndex + 1)}
              aria-label="Next"
              className="rounded-lg border border-white/10 bg-white/5 p-1.5 text-slate-200 hover:bg-white/10"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
            <span className="ml-1 font-mono text-[11px] tabular-nums text-slate-300">
              {activeIndex + 1} / {items.length}
            </span>
          </div>
        )}

        {/* Quick Left / Front / Right Camera Pan Presets */}
        {activeItem && (
          <div className="hidden items-center gap-1 lg:flex">
            <button
              onClick={() => {
                setZoom(1.4);
                setPan({ x: 180, y: 0 });
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/10"
            >
              <ArrowLeft className="h-3 w-3" /> Left
            </button>
            <button
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/10"
            >
              <ArrowUp className="h-3 w-3" /> Front
            </button>
            <button
              onClick={() => {
                setZoom(1.4);
                setPan({ x: -180, y: 0 });
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/10"
            >
              <ArrowRight className="h-3 w-3" /> Right
            </button>
          </div>
        )}
      </footer>
      </>
      )}
    </div>
  );
}
