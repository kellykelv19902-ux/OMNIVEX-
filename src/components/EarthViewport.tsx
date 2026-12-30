import { useEffect, useRef, useState } from 'react';
import {
  Map as MapLibreMap,
  setWorkerUrl,
  type GeoJSONSource,
  type LayerSpecification,
  type MapLayerMouseEvent,
} from 'maplibre-gl';
import type {
  BuildingSelection,
  ComputedRoute,
  CustomMarker,
  DeviceBeaconState,
  GeoJsonFeature,
  GeoJsonFeatureCollection,
  GeoPoint,
  ImportedGeoLayer,
  IssPosition,
  LayerState,
  LiveGpsState,
  LocationHistoryPoint,
  SearchResult,
  SharedUserPosition,
} from '../types/geo.ts';
import { buildTrackNovaStyle, computeSolarLightPosition } from '../map/mapStyles.ts';
import { buildAccuracyCirclePolygon, buildSolarTerminatorGeoJson } from '../utils/geoMath.ts';

// Point MapLibre GL JS v6 to the self-contained worker served from /public
if (typeof window !== 'undefined') {
  setWorkerUrl(new URL('/maplibre-gl-worker.mjs', window.location.origin).href);
}

export interface CameraInfo {
  lat: number;
  lng: number;
  zoom: number;
  pitch: number;
  bearing: number;
}

export interface EarthViewportProps {
  layers: LayerState;
  trafficTileUrl?: string;
  radarTileUrl?: string | null;
  routes: ComputedRoute[];
  selectedRouteIndex: number;
  origin: GeoPoint | null;
  destination: GeoPoint | null;
  waypoints?: GeoPoint[];
  importedGeo?: ImportedGeoLayer[];
  selectedPlace: SearchResult | null;
  nearbyPois: SearchResult[];
  customMarkers: CustomMarker[];
  historyPoints: LocationHistoryPoint[];
  sharedUsers: SharedUserPosition[];
  issPosition?: IssPosition | null;
  trackedBeacon?: DeviceBeaconState | null;
  liveGps: LiveGpsState;
  measureActive: boolean;
  measurePoints: GeoPoint[];
  onMapClick: (lat: number, lng: number, building?: BuildingSelection | null) => void;
  onCursorMove: (lat: number, lng: number) => void;
  onCameraChange: (info: CameraInfo) => void;
  onSelectRoute: (index: number) => void;
  onSelectPoi: (poi: SearchResult) => void;
  onSelectCustomMarker: (marker: CustomMarker) => void;
  onTileStatus: (loading: boolean, error: string | null) => void;
  onMapReady: (map: MapLibreMap) => void;
}

const EMPTY_FC: GeoJsonFeatureCollection = { type: 'FeatureCollection', features: [] };

function isStyleReadyToMutate(map: MapLibreMap): boolean {
  try {
    if (!map.getStyle()) return false;
    const internal = map as unknown as { style?: { _loaded?: boolean } };
    if (internal.style && internal.style._loaded === false) return false;
    return true;
  } catch {
    return false;
  }
}

function syncOverlaySourcesAndLayers(map: MapLibreMap): boolean {
  if (!isStyleReadyToMutate(map)) return false;

  const ensureSource = (id: string, data: GeoJsonFeatureCollection = EMPTY_FC) => {
    if (!map.getSource(id)) {
      map.addSource(id, { type: 'geojson', data });
    }
  };

  ensureSource('tn-night');
  ensureSource('tn-history');
  ensureSource('tn-gps-ring');
  ensureSource('tn-gps-point');
  ensureSource('tn-routes-alt');
  ensureSource('tn-route-active');
  ensureSource('tn-measure-poly');
  ensureSource('tn-measure-line');
  ensureSource('tn-measure-pts');
  ensureSource('tn-imported-geo');
  ensureSource('tn-route-endpoints');
  ensureSource('tn-pois');
  ensureSource('tn-custom-markers');
  if (!map.getSource('tn-shared-users')) {
    map.addSource('tn-shared-users', {
      type: 'geojson',
      data: EMPTY_FC,
      cluster: true,
      clusterMaxZoom: 12,
      clusterRadius: 48,
    });
  }
  ensureSource('tn-iss');
  ensureSource('tn-beacon');
  ensureSource('tn-selected-place');

  const addLayerIfMissing = (layer: LayerSpecification) => {
    if (!map.getLayer(layer.id)) {
      map.addLayer(layer);
    }
  };

  // Subtle night-side solar shadow
  addLayerIfMissing({
    id: 'tn-night-fill',
    type: 'fill',
    source: 'tn-night',
    paint: {
      'fill-color': '#090414',
      'fill-opacity': [
        'interpolate',
        ['linear'],
        ['zoom'],
        0,
        0.36,
        4.5,
        0.26,
        8.5,
        0,
      ],
    },
  });

  // Location history breadcrumb track
  addLayerIfMissing({
    id: 'tn-history-line',
    type: 'line',
    source: 'tn-history',
    filter: ['==', ['geometry-type'], 'LineString'],
    paint: {
      'line-color': '#a78bfa',
      'line-width': 3,
      'line-opacity': 0.85,
      'line-dasharray': [2, 1.5],
    },
  });
  addLayerIfMissing({
    id: 'tn-history-dots',
    type: 'circle',
    source: 'tn-history',
    filter: ['==', ['geometry-type'], 'Point'],
    paint: {
      'circle-radius': 3.5,
      'circle-color': '#c4b5fd',
      'circle-stroke-color': '#0f172a',
      'circle-stroke-width': 1,
    },
  });

  // Route alternatives
  addLayerIfMissing({
    id: 'tn-routes-alt-line',
    type: 'line',
    source: 'tn-routes-alt',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': '#64748b',
      'line-width': 5,
      'line-opacity': 0.72,
    },
  });

  // Active navigation route (electric blue)
  addLayerIfMissing({
    id: 'tn-route-active-casing',
    type: 'line',
    source: 'tn-route-active',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': '#2e1065',
      'line-width': 9.5,
      'line-opacity': 0.88,
    },
  });
  addLayerIfMissing({
    id: 'tn-route-active-line',
    type: 'line',
    source: 'tn-route-active',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': '#a855f7',
      'line-width': 5.5,
      'line-opacity': 1,
    },
  });

  // Measurement polygon & line
  addLayerIfMissing({
    id: 'tn-measure-poly-fill',
    type: 'fill',
    source: 'tn-measure-poly',
    paint: {
      'fill-color': '#f59e0b',
      'fill-opacity': 0.16,
    },
  });
  addLayerIfMissing({
    id: 'tn-measure-line-layer',
    type: 'line',
    source: 'tn-measure-line',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': '#fbbf24',
      'line-width': 2.8,
      'line-dasharray': [2, 1.5],
    },
  });
  addLayerIfMissing({
    id: 'tn-measure-pts-layer',
    type: 'circle',
    source: 'tn-measure-pts',
    paint: {
      'circle-radius': 5.5,
      'circle-color': '#fbbf24',
      'circle-stroke-color': '#0f172a',
      'circle-stroke-width': 2,
    },
  });

  // Imported GeoJSON / KML / GPX layers & geofence zones
  addLayerIfMissing({
    id: 'tn-imported-geo-fill',
    type: 'fill',
    source: 'tn-imported-geo',
    filter: ['==', ['geometry-type'], 'Polygon'],
    paint: {
      'fill-color': ['coalesce', ['get', 'color'], '#3b82f6'],
      'fill-opacity': 0.2,
    },
  });
  addLayerIfMissing({
    id: 'tn-imported-geo-line',
    type: 'line',
    source: 'tn-imported-geo',
    filter: ['any', ['==', ['geometry-type'], 'LineString'], ['==', ['geometry-type'], 'Polygon']],
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': ['coalesce', ['get', 'color'], '#3b82f6'],
      'line-width': ['coalesce', ['get', 'width'], 3.5],
      'line-opacity': 0.95,
    },
  });
  addLayerIfMissing({
    id: 'tn-imported-geo-pts',
    type: 'circle',
    source: 'tn-imported-geo',
    filter: ['==', ['geometry-type'], 'Point'],
    paint: {
      'circle-radius': ['coalesce', ['get', 'radius'], 5.5],
      'circle-color': ['coalesce', ['get', 'color'], '#60a5fa'],
      'circle-stroke-color': '#0b1730',
      'circle-stroke-width': 2,
    },
  });

  // Tracked Mobile Device Beacon + Live Trail
  addLayerIfMissing({
    id: 'tn-beacon-trail',
    type: 'line',
    source: 'tn-beacon',
    filter: ['==', ['geometry-type'], 'LineString'],
    paint: {
      'line-color': '#10b981',
      'line-width': 3.2,
      'line-opacity': 0.9,
      'line-dasharray': [2, 1.2],
    },
  });
  addLayerIfMissing({
    id: 'tn-beacon-halo',
    type: 'circle',
    source: 'tn-beacon',
    filter: ['==', ['geometry-type'], 'Point'],
    paint: {
      'circle-radius': 16,
      'circle-color': '#10b981',
      'circle-opacity': 0.28,
    },
  });
  addLayerIfMissing({
    id: 'tn-beacon-dot',
    type: 'circle',
    source: 'tn-beacon',
    filter: ['==', ['geometry-type'], 'Point'],
    paint: {
      'circle-radius': 7,
      'circle-color': '#10b981',
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 2.5,
    },
  });

  // Live ISS orbital marker
  addLayerIfMissing({
    id: 'tn-iss-halo',
    type: 'circle',
    source: 'tn-iss',
    paint: {
      'circle-radius': 18,
      'circle-color': '#e879f9',
      'circle-opacity': 0.3,
    },
  });
  addLayerIfMissing({
    id: 'tn-iss-dot',
    type: 'circle',
    source: 'tn-iss',
    paint: {
      'circle-radius': 7.5,
      'circle-color': '#f0abfc',
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 2.5,
    },
  });

  // GPS accuracy ring & current position (electric blue)
  addLayerIfMissing({
    id: 'tn-gps-ring-fill',
    type: 'fill',
    source: 'tn-gps-ring',
    paint: {
      'fill-color': '#a855f7',
      'fill-opacity': 0.18,
    },
  });
  addLayerIfMissing({
    id: 'tn-gps-ring-outline',
    type: 'line',
    source: 'tn-gps-ring',
    paint: {
      'line-color': '#d8b4fe',
      'line-width': 1.5,
      'line-opacity': 0.72,
    },
  });
  addLayerIfMissing({
    id: 'tn-gps-point-layer',
    type: 'circle',
    source: 'tn-gps-point',
    paint: {
      'circle-radius': 7.5,
      'circle-color': '#a855f7',
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 2.5,
    },
  });

  // Nearby POIs
  addLayerIfMissing({
    id: 'tn-pois-circle',
    type: 'circle',
    source: 'tn-pois',
    paint: {
      'circle-radius': 6,
      'circle-color': '#10b981',
      'circle-stroke-color': '#090414',
      'circle-stroke-width': 2,
    },
  });

  // Custom saved markers
  addLayerIfMissing({
    id: 'tn-custom-markers-circle',
    type: 'circle',
    source: 'tn-custom-markers',
    paint: {
      'circle-radius': 7.5,
      'circle-color': ['coalesce', ['get', 'color'], '#a855f7'],
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 2,
    },
  });
  addLayerIfMissing({
    id: 'tn-custom-markers-label',
    type: 'symbol',
    source: 'tn-custom-markers',
    layout: {
      'text-field': ['get', 'title'],
      'text-font': ['Noto Sans Bold'],
      'text-size': 11,
      'text-offset': [0, 1.35],
      'text-anchor': 'top',
    },
    paint: {
      'text-color': '#f8fafc',
      'text-halo-color': 'rgba(2, 6, 23, 0.9)',
      'text-halo-width': 1.6,
    },
  });

  // Authorized devices & shared-user locations (clustered at wide zoom)
  addLayerIfMissing({
    id: 'tn-shared-users-clusters',
    type: 'circle',
    source: 'tn-shared-users',
    filter: ['has', 'point_count'],
    paint: {
      'circle-color': [
        'step',
        ['get', 'point_count'],
        '#2563eb',
        5,
        '#1d4ed8',
        15,
        '#1e40af',
      ],
      'circle-radius': ['step', ['get', 'point_count'], 16, 5, 20, 15, 24],
      'circle-stroke-color': '#93c5fd',
      'circle-stroke-width': 2,
      'circle-opacity': 0.92,
    },
  });
  addLayerIfMissing({
    id: 'tn-shared-users-cluster-count',
    type: 'symbol',
    source: 'tn-shared-users',
    filter: ['has', 'point_count'],
    layout: {
      'text-field': ['get', 'point_count_abbreviated'],
      'text-font': ['Noto Sans Bold'],
      'text-size': 12,
    },
    paint: {
      'text-color': '#ffffff',
    },
  });
  addLayerIfMissing({
    id: 'tn-shared-users-circle',
    type: 'circle',
    source: 'tn-shared-users',
    filter: ['!', ['has', 'point_count']],
    paint: {
      'circle-radius': 8,
      'circle-color': [
        'match',
        ['get', 'signalState'],
        'live',
        '#10b981',
        'delayed',
        '#f59e0b',
        'offline',
        '#64748b',
        '#3b82f6',
      ],
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 2.2,
    },
  });
  addLayerIfMissing({
    id: 'tn-shared-users-label',
    type: 'symbol',
    source: 'tn-shared-users',
    filter: ['!', ['has', 'point_count']],
    layout: {
      'text-field': ['get', 'label'],
      'text-font': ['Noto Sans Bold'],
      'text-size': 11,
      'text-offset': [0, 1.35],
      'text-anchor': 'top',
    },
    paint: {
      'text-color': '#e2e8f0',
      'text-halo-color': 'rgba(2, 6, 23, 0.92)',
      'text-halo-width': 1.6,
    },
  });

  // Route endpoints
  addLayerIfMissing({
    id: 'tn-route-endpoints-circle',
    type: 'circle',
    source: 'tn-route-endpoints',
    paint: {
      'circle-radius': 8,
      'circle-color': ['match', ['get', 'role'], 'origin', '#22c55e', '#ef4444'],
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 2.5,
    },
  });

  // Active selected place marker
  addLayerIfMissing({
    id: 'tn-selected-place-halo',
    type: 'circle',
    source: 'tn-selected-place',
    paint: {
      'circle-radius': 15,
      'circle-color': '#a855f7',
      'circle-opacity': 0.28,
    },
  });
  addLayerIfMissing({
    id: 'tn-selected-place-dot',
    type: 'circle',
    source: 'tn-selected-place',
    paint: {
      'circle-radius': 7,
      'circle-color': '#d8b4fe',
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 2.5,
    },
  });

  return true;
}

export default function EarthViewport({
  layers,
  trafficTileUrl,
  radarTileUrl,
  routes,
  selectedRouteIndex,
  origin,
  destination,
  waypoints = [],
  importedGeo = [],
  selectedPlace,
  nearbyPois,
  customMarkers,
  historyPoints,
  sharedUsers,
  issPosition = null,
  trackedBeacon = null,
  liveGps,
  measureActive,
  measurePoints,
  onMapClick,
  onCursorMove,
  onCameraChange,
  onSelectRoute,
  onSelectPoi,
  onSelectCustomMarker,
  onTileStatus,
  onMapReady,
}: EarthViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const styleReadyRef = useRef(false);
  const [styleVersion, setStyleVersion] = useState(0);
  const skipInitialStyleEffectRef = useRef(true);
  const layersRef = useRef(layers);
  layersRef.current = layers;
  const [webglError, setWebglError] = useState<string | null>(null);

  // Refs for latest callback handlers without re-initializing map
  const propsRef = useRef({
    onMapClick,
    onCursorMove,
    onCameraChange,
    onSelectRoute,
    onSelectPoi,
    onSelectCustomMarker,
    onTileStatus,
    onMapReady,
    nearbyPois,
    customMarkers,
    measureActive,
  });
  propsRef.current = {
    onMapClick,
    onCursorMove,
    onCameraChange,
    onSelectRoute,
    onSelectPoi,
    onSelectCustomMarker,
    onTileStatus,
    onMapReady,
    nearbyPois,
    customMarkers,
    measureActive,
  };

  // Push all live GeoJSON data into map sources
  const syncAllData = (map: MapLibreMap) => {
    if (!styleReadyRef.current || !isStyleReadyToMutate(map)) return;
    try {
      if (!syncOverlaySourcesAndLayers(map)) return;
    } catch (err) {
      if (err instanceof Error && err.message.includes('Style is not done loading')) {
        styleReadyRef.current = false;
        return;
      }
      throw err;
    }

    const setSrc = (id: string, data: GeoJsonFeatureCollection) => {
      const src = map.getSource(id) as GeoJSONSource | undefined;
      if (src) src.setData(data);
    };

    // Day/night terminator shadow
    setSrc('tn-night', layers.showDayNight ? buildSolarTerminatorGeoJson(layers.dayNightHourUtc) : EMPTY_FC);

    // Location history trail
    if (layers.showLocationHistory && historyPoints.length > 0) {
      const ordered = [...historyPoints].reverse();
      const features: GeoJsonFeature[] = ordered.map((pt) => ({
        type: 'Feature',
        properties: { id: pt.id },
        geometry: { type: 'Point', coordinates: [pt.lng, pt.lat] },
      }));
      if (ordered.length >= 2) {
        features.push({
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: ordered.map((pt) => [pt.lng, pt.lat]),
          },
        });
      }
      setSrc('tn-history', { type: 'FeatureCollection', features });
    } else {
      setSrc('tn-history', EMPTY_FC);
    }

    // Live GPS accuracy circle & dot
    if (liveGps.lat !== null && liveGps.lng !== null) {
      setSrc('tn-gps-ring', {
        type: 'FeatureCollection',
        features: [
          buildAccuracyCirclePolygon(liveGps.lat, liveGps.lng, liveGps.accuracyM ?? 20),
        ],
      });
      setSrc('tn-gps-point', {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {},
            geometry: { type: 'Point', coordinates: [liveGps.lng, liveGps.lat] },
          },
        ],
      });
    } else {
      setSrc('tn-gps-ring', EMPTY_FC);
      setSrc('tn-gps-point', EMPTY_FC);
    }

    // Routes (alternatives + active)
    const altFeatures: GeoJsonFeature[] = [];
    let activeFeature: GeoJsonFeature | null = null;
    routes.forEach((route, idx) => {
      const feat: GeoJsonFeature = {
        type: 'Feature',
        properties: { routeIndex: idx },
        geometry: route.geometry,
      };
      if (idx === selectedRouteIndex) activeFeature = feat;
      else altFeatures.push(feat);
    });
    setSrc('tn-routes-alt', { type: 'FeatureCollection', features: altFeatures });
    setSrc('tn-route-active', {
      type: 'FeatureCollection',
      features: activeFeature ? [activeFeature] : [],
    });

    // Origin / destination markers
    const endPts: GeoJsonFeature[] = [];
    if (origin) {
      endPts.push({
        type: 'Feature',
        properties: { role: 'origin' },
        geometry: { type: 'Point', coordinates: [origin.lng, origin.lat] },
      });
    }
    if (destination) {
      endPts.push({
        type: 'Feature',
        properties: { role: 'destination' },
        geometry: { type: 'Point', coordinates: [destination.lng, destination.lat] },
      });
    }
    setSrc('tn-route-endpoints', { type: 'FeatureCollection', features: endPts });

    // Measurement line / polygon / vertices
    if (measurePoints.length > 0) {
      setSrc('tn-measure-pts', {
        type: 'FeatureCollection',
        features: measurePoints.map((p, i) => ({
          type: 'Feature',
          properties: { idx: i },
          geometry: { type: 'Point', coordinates: [p.lng, p.lat] },
        })),
      });
      setSrc('tn-measure-line', {
        type: 'FeatureCollection',
        features:
          measurePoints.length >= 2
            ? [
                {
                  type: 'Feature',
                  properties: {},
                  geometry: {
                    type: 'LineString',
                    coordinates: measurePoints.map((p) => [p.lng, p.lat]),
                  },
                },
              ]
            : [],
      });
      setSrc('tn-measure-poly', {
        type: 'FeatureCollection',
        features:
          measurePoints.length >= 3
            ? [
                {
                  type: 'Feature',
                  properties: {},
                  geometry: {
                    type: 'Polygon',
                    coordinates: [
                      [
                        ...measurePoints.map((p) => [p.lng, p.lat]),
                        [measurePoints[0].lng, measurePoints[0].lat],
                      ],
                    ],
                  },
                },
              ]
            : [],
      });
    } else {
      setSrc('tn-measure-pts', EMPTY_FC);
      setSrc('tn-measure-line', EMPTY_FC);
      setSrc('tn-measure-poly', EMPTY_FC);
    }

    // Imported KML / GeoJSON / GPX layers
    const importedFeatures: GeoJsonFeature[] = [];
    for (const layer of importedGeo) {
      for (const f of layer.data.features) {
        importedFeatures.push(f);
      }
    }
    setSrc('tn-imported-geo', { type: 'FeatureCollection', features: importedFeatures });

    // Multi-stop waypoints appended into route endpoints visual layer if present
    if (waypoints.length > 0) {
      const epSrc = map.getSource('tn-route-endpoints') as GeoJSONSource | undefined;
      if (epSrc) {
        const epFeatures: GeoJsonFeature[] = [];
        if (origin) epFeatures.push({ type: 'Feature', properties: { kind: 'origin' }, geometry: { type: 'Point', coordinates: [origin.lng, origin.lat] } });
        waypoints.forEach((wp, i) =>
          epFeatures.push({ type: 'Feature', properties: { kind: 'waypoint', idx: i + 1 }, geometry: { type: 'Point', coordinates: [wp.lng, wp.lat] } }),
        );
        if (destination) epFeatures.push({ type: 'Feature', properties: { kind: 'dest' }, geometry: { type: 'Point', coordinates: [destination.lng, destination.lat] } });
        epSrc.setData({ type: 'FeatureCollection', features: epFeatures });
      }
    }

    // Nearby POIs
    setSrc('tn-pois', {
      type: 'FeatureCollection',
      features: nearbyPois.map((p) => ({
        type: 'Feature',
        properties: { id: p.id, name: p.name },
        geometry: { type: 'Point', coordinates: [p.lng, p.lat] },
      })),
    });

    // Custom markers
    setSrc(
      'tn-custom-markers',
      layers.showCustomMarkers
        ? {
            type: 'FeatureCollection',
            features: customMarkers.map((m) => ({
              type: 'Feature',
              properties: { id: m.id, title: m.title, color: m.color },
              geometry: { type: 'Point', coordinates: [m.lng, m.lat] },
            })),
          }
        : EMPTY_FC,
    );

    // Authorized devices & shared user positions
    setSrc(
      'tn-shared-users',
      layers.showSharedUsers
        ? {
            type: 'FeatureCollection',
            features: sharedUsers
              .filter((u) => u.sharingEnabled && u.lastLat !== null && u.lastLng !== null)
              .map((u) => ({
                type: 'Feature',
                properties: {
                  id: u.id,
                  label: u.shareLabel || u.displayName || u.email || 'Authorized device',
                  signalState: u.signalState || 'live',
                },
                geometry: { type: 'Point', coordinates: [u.lastLng!, u.lastLat!] },
              })),
          }
        : EMPTY_FC,
    );

    // Live ISS orbital marker
    setSrc('tn-iss', {
      type: 'FeatureCollection',
      features: issPosition
        ? [
            {
              type: 'Feature',
              properties: { name: 'ISS (Zarya)' },
              geometry: { type: 'Point', coordinates: [issPosition.lng, issPosition.lat] },
            },
          ]
        : [],
    });

    // Live tracked mobile device beacon + trail
    const beaconFeatures: GeoJsonFeature[] = [];
    if (trackedBeacon?.trail && trackedBeacon.trail.length >= 2) {
      beaconFeatures.push({
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'LineString',
          coordinates: trackedBeacon.trail.map((p) => [p.lng, p.lat]),
        },
      });
    }
    if (trackedBeacon?.latest) {
      beaconFeatures.push({
        type: 'Feature',
        properties: { label: trackedBeacon.label },
        geometry: {
          type: 'Point',
          coordinates: [trackedBeacon.latest.lng, trackedBeacon.latest.lat],
        },
      });
    }
    setSrc('tn-beacon', { type: 'FeatureCollection', features: beaconFeatures });

    // Selected search/pin marker
    setSrc('tn-selected-place', {
      type: 'FeatureCollection',
      features: selectedPlace
        ? [
            {
              type: 'Feature',
              properties: { name: selectedPlace.name },
              geometry: { type: 'Point', coordinates: [selectedPlace.lng, selectedPlace.lat] },
            },
          ]
        : [],
    });
  };

  // Keep latest sync ref so style.load always restores overlays
  const syncAllDataRef = useRef(syncAllData);
  syncAllDataRef.current = syncAllData;

  // Initialize MapLibre GL JS once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    let map: MapLibreMap;
    try {
      map = new MapLibreMap({
        container: containerRef.current,
        style: buildTrackNovaStyle({
          baseStyle: layers.baseStyle,
          showBuildings3D: layers.showBuildings3D,
          showBoundaries: layers.showBoundaries,
          showLabels: layers.showLabels,
          showTerrain: layers.showTerrain,
          is3DGlobe: layers.is3DGlobe,
          lowBandwidth: layers.lowBandwidth,
          showTraffic: layers.showTraffic,
          trafficTileUrl,
          dayNightHourUtc: layers.dayNightHourUtc,
        }),
        center: [14.5, 13.5], // Opens framed around Africa, Nigeria, Sahara & Mediterranean
        zoom:
          typeof window !== 'undefined' && window.innerWidth < 480
            ? 1.45
            : typeof window !== 'undefined' && window.innerWidth < 768
              ? 1.85
              : 2.35,
        pitch: 0,
        bearing: 0,
        maxPitch: 75,
        maxTileCacheSize: 512,
        attributionControl: false,
      });
    } catch (error) {
      console.error('WebGL MapLibre initialization failed:', error);
      setWebglError(
        'WebGL 3D rendering is unavailable in this browser context. Please enable hardware acceleration to explore the interactive Earth.',
      );
      return;
    }

    mapRef.current = map;

    const canvas = map.getCanvas();
    const handleContextLost = (e: Event) => {
      e.preventDefault();
      propsRef.current.onTileStatus(false, '3D graphics context paused. Restoring…');
    };
    const handleContextRestored = () => {
      propsRef.current.onTileStatus(false, null);
    };
    canvas.addEventListener('webglcontextlost', handleContextLost);
    canvas.addEventListener('webglcontextrestored', handleContextRestored);

    map.on('style.load', () => {
      if (mapRef.current !== map || !isStyleReadyToMutate(map)) return;
      styleReadyRef.current = true;
      setStyleVersion((v) => v + 1);
      const curLayers = layersRef.current;
      if (curLayers.showTerrain && !curLayers.lowBandwidth) {
        try {
          map.setTerrain({
            source: 'terrain-dem',
            exaggeration: curLayers.terrainExaggeration,
          });
        } catch {
          // Graceful fallback if terrain DEM unavailable on this zoom
        }
      }
      syncAllDataRef.current(map);
    });

    map.on('load', () => {
      propsRef.current.onTileStatus(false, null);
      propsRef.current.onMapReady(map);
    });

    map.on('dataloading', () => propsRef.current.onTileStatus(true, null));
    map.on('idle', () => propsRef.current.onTileStatus(false, null));
    map.on('error', (evt) => {
      const msg = evt.error?.message || '';
      if (msg.includes('Failed to fetch') || msg.includes('tile')) {
        propsRef.current.onTileStatus(false, 'Some map tiles are temporarily unavailable.');
      }
    });

    map.on('move', () => {
      const c = map.getCenter();
      propsRef.current.onCameraChange({
        lat: c.lat,
        lng: c.lng,
        zoom: map.getZoom(),
        pitch: map.getPitch(),
        bearing: map.getBearing(),
      });
    });

    map.on('mousemove', (e) => {
      propsRef.current.onCursorMove(e.lngLat.lat, e.lngLat.lng);
    });

    map.on('click', (e: MapLayerMouseEvent) => {
      // If measuring distance/area, pass coordinates directly
      if (propsRef.current.measureActive) {
        propsRef.current.onMapClick(e.lngLat.lat, e.lngLat.lng, null);
        return;
      }

      // Check alternate route line click
      if (map.getLayer('tn-routes-alt-line')) {
        const routeHits = map.queryRenderedFeatures(e.point, {
          layers: ['tn-routes-alt-line'],
        });
        const idx = routeHits[0]?.properties?.['routeIndex'];
        if (typeof idx === 'number') {
          propsRef.current.onSelectRoute(idx);
          return;
        }
      }

      // Check custom saved marker click
      if (map.getLayer('tn-custom-markers-circle')) {
        const markerHits = map.queryRenderedFeatures(e.point, {
          layers: ['tn-custom-markers-circle'],
        });
        const markerId = markerHits[0]?.properties?.['id'];
        if (markerId !== undefined) {
          const found = propsRef.current.customMarkers.find((m) => m.id === Number(markerId));
          if (found) {
            propsRef.current.onSelectCustomMarker(found);
            return;
          }
        }
      }

      // Expand device cluster on click
      if (map.getLayer('tn-shared-users-clusters')) {
        const clusterHits = map.queryRenderedFeatures(e.point, {
          layers: ['tn-shared-users-clusters'],
        });
        const clusterId = clusterHits[0]?.properties?.['cluster_id'];
        if (typeof clusterId === 'number') {
          const src = map.getSource('tn-shared-users') as GeoJSONSource | undefined;
          const coords = (clusterHits[0]?.geometry as { coordinates?: [number, number] })?.coordinates;
          if (src && coords) {
            src
              .getClusterExpansionZoom(clusterId)
              .then((zoom) => {
                map.easeTo({ center: coords, zoom: Math.min(zoom + 0.5, 16), duration: 500 });
              })
              .catch(() => {});
            return;
          }
        }
      }

      // Check nearby POI click
      if (map.getLayer('tn-pois-circle')) {
        const poiHits = map.queryRenderedFeatures(e.point, {
          layers: ['tn-pois-circle'],
        });
        const poiId = poiHits[0]?.properties?.['id'];
        if (poiId !== undefined) {
          const found = propsRef.current.nearbyPois.find((p) => p.id === String(poiId));
          if (found) {
            propsRef.current.onSelectPoi(found);
            return;
          }
        }
      }

      // Check 3D or 2D building inspection click
      const bldgLayers = ['building-3d', 'building-2d'].filter((l) => map.getLayer(l));
      let building: BuildingSelection | null = null;
      if (bldgLayers.length > 0) {
        const hits = map.queryRenderedFeatures(e.point, { layers: bldgLayers });
        const f = hits[0];
        if (f) {
          const p = f.properties ?? {};
          building = {
            id: String(f.id ?? `${e.lngLat.lat.toFixed(5)}-${e.lngLat.lng.toFixed(5)}`),
            name: typeof p['name'] === 'string' ? p['name'] : undefined,
            heightM:
              typeof p['render_height'] === 'number'
                ? p['render_height']
                : typeof p['height'] === 'number'
                  ? p['height']
                  : undefined,
            minHeightM:
              typeof p['render_min_height'] === 'number' ? p['render_min_height'] : undefined,
            levels:
              typeof p['building:levels'] === 'number'
                ? p['building:levels']
                : typeof p['levels'] === 'number'
                  ? p['levels']
                  : undefined,
            buildingType:
              typeof p['class'] === 'string'
                ? p['class']
                : typeof p['type'] === 'string'
                  ? p['type']
                  : 'Building',
            lat: e.lngLat.lat,
            lng: e.lngLat.lng,
          };
        }
      }

      propsRef.current.onMapClick(e.lngLat.lat, e.lngLat.lng, building);
    });

    const ro =
      typeof ResizeObserver !== 'undefined' && containerRef.current
        ? new ResizeObserver(() => {
            if (mapRef.current === map) {
              try {
                map.resize();
              } catch {
                // Ignore resize during teardown
              }
            }
          })
        : null;
    if (ro && containerRef.current) ro.observe(containerRef.current);

    return () => {
      ro?.disconnect();
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      canvas.removeEventListener('webglcontextrestored', handleContextRestored);
      styleReadyRef.current = false;
      skipInitialStyleEffectRef.current = true;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Update cursor when measure mode is active
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = measureActive ? 'crosshair' : '';
  }, [measureActive]);

  // Rebuild style whenever baseStyle / major layer flags change (skip initial mount)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (skipInitialStyleEffectRef.current) {
      skipInitialStyleEffectRef.current = false;
      return;
    }
    styleReadyRef.current = false;
    map.setStyle(
      buildTrackNovaStyle({
        baseStyle: layers.baseStyle,
        showBuildings3D: layers.showBuildings3D,
        showBoundaries: layers.showBoundaries,
        showLabels: layers.showLabels,
        showTerrain: layers.showTerrain,
        is3DGlobe: layersRef.current.is3DGlobe,
        lowBandwidth: layers.lowBandwidth,
        showTraffic: layers.showTraffic,
        trafficTileUrl,
        dayNightHourUtc: layersRef.current.dayNightHourUtc,
      }),
      { diff: false },
    );
  }, [
    layers.baseStyle,
    layers.showBuildings3D,
    layers.showBoundaries,
    layers.showLabels,
    layers.showTerrain,
    layers.lowBandwidth,
    layers.showTraffic,
    trafficTileUrl,
  ]);

  // Keep directional sun light & terminator shadow synced to UTC clock
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const applySolar = () => {
      if (!styleReadyRef.current) return;
      try {
        map.setLight({
          anchor: 'viewport',
          color: '#fffdf8',
          intensity: 0.58,
          position: computeSolarLightPosition(layersRef.current.dayNightHourUtc),
        });
        const nightSrc = map.getSource('tn-night') as GeoJSONSource | undefined;
        if (nightSrc) {
          nightSrc.setData(
            layersRef.current.showDayNight
              ? buildSolarTerminatorGeoJson(layersRef.current.dayNightHourUtc)
              : EMPTY_FC,
          );
        }
      } catch {
        // Ignore if style is currently swapping
      }
    };

    applySolar();
    if (layers.dayNightHourUtc === null && layers.showDayNight) {
      const id = setInterval(applySolar, 30_000);
      return () => clearInterval(id);
    }
    return undefined;
  }, [layers.dayNightHourUtc, layers.showDayNight]);

  // Smoothly toggle 3D Globe <-> 2D Mercator without reloading tiles
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    try {
      map.setProjection({ type: layers.is3DGlobe ? 'globe' : 'mercator' });
      if (layers.is3DGlobe) {
        map.setSky({
          'sky-color': '#06020e',
          'sky-horizon-blend': 0.55,
          'horizon-color': '#9333ea',
          'horizon-fog-blend': 0.45,
          'fog-color': '#16072e',
          'fog-ground-blend': 0.35,
          'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 0.9, 6, 0.35, 11, 0],
        });
      } else {
        map.setSky(undefined as unknown as Parameters<MapLibreMap['setSky']>[0]);
      }
    } catch {
      // Safe fallback while style is transitioning
    }
  }, [layers.is3DGlobe]);

  // Adjust terrain exaggeration dynamically without rebuilding style
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    try {
      if (layers.showTerrain && !layers.lowBandwidth) {
        map.setTerrain({
          source: 'terrain-dem',
          exaggeration: layers.terrainExaggeration,
        });
      } else {
        map.setTerrain(null);
      }
    } catch {
      // Ignore if style is transitioning
    }
  }, [layers.showTerrain, layers.terrainExaggeration, layers.lowBandwidth]);

  // Push overlay data updates
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    syncAllData(map);
  }, [
    layers.showDayNight,
    layers.dayNightHourUtc,
    layers.showCustomMarkers,
    layers.showLocationHistory,
    layers.showSharedUsers,
    routes,
    selectedRouteIndex,
    origin,
    destination,
    selectedPlace,
    nearbyPois,
    customMarkers,
    historyPoints,
    sharedUsers,
    liveGps.lat,
    liveGps.lng,
    liveGps.accuracyM,
    measurePoints,
    importedGeo,
    waypoints,
    issPosition,
    trackedBeacon,
  ]);

  // Live RainViewer precipitation radar raster layer
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current || !isStyleReadyToMutate(map)) return;
    const layerId = 'tn-radar-layer';
    const sourceId = 'tn-radar-src';

    const removeRadar = () => {
      try {
        if (map.getLayer(layerId)) map.removeLayer(layerId);
        if (map.getSource(sourceId)) map.removeSource(sourceId);
      } catch {
        // Style transitioning
      }
    };

    if (!layers.showRadar || !radarTileUrl) {
      removeRadar();
      return;
    }

    try {
      const existingSrc = map.getSource(sourceId) as
        | { setTiles?: (tiles: string[]) => void }
        | undefined;
      if (existingSrc && typeof existingSrc.setTiles === 'function') {
        existingSrc.setTiles([radarTileUrl]);
        if (map.getLayer(layerId)) {
          map.setPaintProperty(layerId, 'raster-opacity', layers.radarOpacity);
        }
        return;
      }
      removeRadar();
      map.addSource(sourceId, {
        type: 'raster',
        tiles: [radarTileUrl],
        tileSize: 256,
        maxzoom: 7,
      });
      const beforeLayer = map.getLayer('tn-night-fill') ? 'tn-night-fill' : undefined;
      map.addLayer(
        {
          id: layerId,
          type: 'raster',
          source: sourceId,
          paint: {
            'raster-opacity': layers.radarOpacity,
            'raster-fade-duration': 180,
          },
        },
        beforeLayer,
      );
    } catch {
      // Safe fallback while style is reloading
    }
  }, [layers.showRadar, layers.radarOpacity, radarTileUrl, layers.baseStyle, styleVersion]);

  // Gentle planetary rotation when in 3D globe orbital view
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !layers.autoRotate || !layers.is3DGlobe) return;

    let rafId = 0;
    let userInteracting = false;
    let lastTime = performance.now();

    const pause = () => {
      userInteracting = true;
    };
    const resume = () => {
      userInteracting = false;
      lastTime = performance.now();
    };

    map.on('mousedown', pause);
    map.on('touchstart', pause);
    map.on('wheel', pause);
    map.on('mouseup', resume);
    map.on('touchend', resume);

    const spin = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;
      if (!userInteracting && map.getZoom() < 4.5) {
        const c = map.getCenter();
        map.jumpTo({ center: [c.lng + dt * 4.5, c.lat] });
      }
      rafId = requestAnimationFrame(spin);
    };
    rafId = requestAnimationFrame(spin);

    return () => {
      cancelAnimationFrame(rafId);
      map.off('mousedown', pause);
      map.off('touchstart', pause);
      map.off('wheel', pause);
      map.off('mouseup', resume);
      map.off('touchend', resume);
    };
  }, [layers.autoRotate, layers.is3DGlobe]);

  if (webglError) {
    return (
      <div className="earth-space-backdrop flex h-full w-full items-center justify-center p-6 text-center">
        <div className="tn-glass max-w-md rounded-2xl p-6">
          <h2 className="text-lg font-semibold text-white">3D Map Viewport Unavailable</h2>
          <p className="mt-2 text-sm text-slate-300">{webglError}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="earth-space-backdrop relative h-full w-full overflow-hidden">
      <div ref={containerRef} className="h-full w-full" aria-label="OMNIVEX interactive 3D Earth and map" />
    </div>
  );
}
