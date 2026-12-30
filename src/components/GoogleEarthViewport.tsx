/// <reference types="google.maps" />
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  AltitudeMode,
  APIProvider,
  CollisionBehavior,
  Map as GoogleMap2D,
  Pin,
  useMap,
  type MapCameraChangedEvent,
  type MapMouseEvent,
} from '@vis.gl/react-google-maps';
import {
  GestureHandling,
  Map3D,
  MapMode,
  Marker3D,
  Polygon3D,
  Polyline3D,
  type Map3DCameraChangedEvent,
  type Map3DClickEvent,
  type Map3DRef,
  type Map3DSteadyChangeEvent,
} from '@vis.gl/react-google-maps/3d';
import type {
  BuildingSelection,
  ComputedRoute,
  CustomMarker,
  DeviceBeaconState,
  GeoPoint,
  ImportedGeoLayer,
  IssPosition,
  LayerState,
  LiveGpsState,
  LocationHistoryPoint,
  SearchResult,
  SharedUserPosition,
} from '../types/geo.ts';
import {
  boundsToRangeMeters,
  normalizeHeadingDeg,
  rangeMetersToZoom,
  supportsWebGL2,
  zoomToRangeMeters,
  type EarthCameraController,
  type UnifiedCameraState,
} from '../map/cameraBridge.ts';
import { buildAccuracyCirclePolygon } from '../utils/geoMath.ts';

const GMP_ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

export interface GoogleEarthViewportProps {
  apiKey: string;
  layers: LayerState;
  initialCamera: UnifiedCameraState;
  routes: ComputedRoute[];
  selectedRouteIndex: number;
  origin: GeoPoint | null;
  destination: GeoPoint | null;
  waypoints?: GeoPoint[];
  importedGeo?: ImportedGeoLayer[];
  radarTileUrl?: string | null;
  radarOpacity?: number;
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
  onCameraChange: (info: UnifiedCameraState) => void;
  onSelectRoute: (index: number) => void;
  onSelectPoi: (poi: SearchResult) => void;
  onSelectCustomMarker: (marker: CustomMarker) => void;
  onTileStatus: (loading: boolean, error: string | null) => void;
  onControllerReady: (controller: EarthCameraController) => void;
  on3DUnavailable?: (reason: string) => void;
  onAuthOrQuotaError?: () => void;
}

function toLatLngPath(coords: number[][]): google.maps.LatLngLiteral[] {
  return coords
    .filter((pt) => pt.length >= 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1]))
    .map(([lng, lat]) => ({ lat, lng }));
}

function hexWithAlpha(hex: string, alphaHex: string): string {
  if (/^#[0-9a-fA-F]{6}$/.test(hex)) return `${hex}${alphaHex}`;
  if (/^#[0-9a-fA-F]{8}$/.test(hex)) return hex;
  return `#a855f7${alphaHex}`;
}

interface Overlay2DProps {
  routes: ComputedRoute[];
  selectedRouteIndex: number;
  showHistory: boolean;
  historyPoints: LocationHistoryPoint[];
  gpsRingPath: google.maps.LatLngLiteral[];
  measurePoints: GeoPoint[];
  importedGeo?: ImportedGeoLayer[];
  radarTileUrl?: string | null;
  radarOpacity?: number;
  onSelectRoute: (index: number) => void;
}

/**
 * Imperative vector overlays for Google Maps 2D mode.
 * Stored in refs so React re-renders never leak or duplicate shapes.
 */
function Google2DVectorOverlays({
  routes,
  selectedRouteIndex,
  showHistory,
  historyPoints,
  gpsRingPath,
  measurePoints,
  importedGeo = [],
  radarTileUrl,
  radarOpacity = 0.65,
  onSelectRoute,
}: Overlay2DProps) {
  const map = useMap();
  const routeLinesRef = useRef<google.maps.Polyline[]>([]);
  const historyLineRef = useRef<google.maps.Polyline | null>(null);
  const gpsPolyRef = useRef<google.maps.Polygon | null>(null);
  const measureLineRef = useRef<google.maps.Polyline | null>(null);
  const measurePolyRef = useRef<google.maps.Polygon | null>(null);
  const importedShapesRef = useRef<Array<google.maps.Polyline | google.maps.Polygon>>([]);
  const onSelectRouteRef = useRef(onSelectRoute);
  onSelectRouteRef.current = onSelectRoute;

  useEffect(() => {
    if (!map) return;

    // Clear previous route polylines
    routeLinesRef.current.forEach((line) => line.setMap(null));
    routeLinesRef.current = [];

    routes.forEach((route, idx) => {
      const isSelected = idx === selectedRouteIndex;
      const path = toLatLngPath(route.geometry.coordinates);
      if (path.length < 2) return;
      if (isSelected) {
        const casing = new google.maps.Polyline({
          map,
          path,
          geodesic: true,
          strokeColor: '#2e1065',
          strokeOpacity: 0.9,
          strokeWeight: 9,
          zIndex: 9,
        });
        routeLinesRef.current.push(casing);
      }
      const line = new google.maps.Polyline({
        map,
        path,
        geodesic: true,
        strokeColor: isSelected ? '#a855f7' : '#64748b',
        strokeOpacity: isSelected ? 1 : 0.72,
        strokeWeight: isSelected ? 5.5 : 4.5,
        zIndex: isSelected ? 10 : 5,
      });
      if (!isSelected) {
        line.addListener('click', () => onSelectRouteRef.current(idx));
      }
      routeLinesRef.current.push(line);
    });

    return () => {
      routeLinesRef.current.forEach((line) => line.setMap(null));
      routeLinesRef.current = [];
    };
  }, [map, routes, selectedRouteIndex]);

  useEffect(() => {
    if (!map) return;
    if (historyLineRef.current) {
      historyLineRef.current.setMap(null);
      historyLineRef.current = null;
    }
    if (showHistory && historyPoints.length >= 2) {
      const ordered = [...historyPoints].reverse();
      historyLineRef.current = new google.maps.Polyline({
        map,
        path: ordered.map((pt) => ({ lat: pt.lat, lng: pt.lng })),
        geodesic: true,
        strokeColor: '#a78bfa',
        strokeOpacity: 0.85,
        strokeWeight: 3,
        zIndex: 6,
      });
    }
    return () => {
      if (historyLineRef.current) {
        historyLineRef.current.setMap(null);
        historyLineRef.current = null;
      }
    };
  }, [map, showHistory, historyPoints]);

  useEffect(() => {
    if (!map) return;
    if (gpsPolyRef.current) {
      gpsPolyRef.current.setMap(null);
      gpsPolyRef.current = null;
    }
    if (gpsRingPath.length >= 3) {
      gpsPolyRef.current = new google.maps.Polygon({
        map,
        paths: gpsRingPath,
        strokeColor: '#d8b4fe',
        strokeOpacity: 0.78,
        strokeWeight: 1.5,
        fillColor: '#a855f7',
        fillOpacity: 0.16,
        clickable: false,
        zIndex: 4,
      });
    }
    return () => {
      if (gpsPolyRef.current) {
        gpsPolyRef.current.setMap(null);
        gpsPolyRef.current = null;
      }
    };
  }, [map, gpsRingPath]);

  useEffect(() => {
    if (!map) return;
    if (measureLineRef.current) {
      measureLineRef.current.setMap(null);
      measureLineRef.current = null;
    }
    if (measurePolyRef.current) {
      measurePolyRef.current.setMap(null);
      measurePolyRef.current = null;
    }
    if (measurePoints.length >= 2) {
      measureLineRef.current = new google.maps.Polyline({
        map,
        path: measurePoints.map((p) => ({ lat: p.lat, lng: p.lng })),
        geodesic: true,
        strokeColor: '#fbbf24',
        strokeOpacity: 0.95,
        strokeWeight: 3,
        clickable: false,
        zIndex: 12,
      });
    }
    if (measurePoints.length >= 3) {
      measurePolyRef.current = new google.maps.Polygon({
        map,
        paths: measurePoints.map((p) => ({ lat: p.lat, lng: p.lng })),
        strokeColor: '#fbbf24',
        strokeOpacity: 0.7,
        strokeWeight: 1.5,
        fillColor: '#f59e0b',
        fillOpacity: 0.18,
        clickable: false,
        zIndex: 11,
      });
    }
    return () => {
      if (measureLineRef.current) {
        measureLineRef.current.setMap(null);
        measureLineRef.current = null;
      }
      if (measurePolyRef.current) {
        measurePolyRef.current.setMap(null);
        measurePolyRef.current = null;
      }
    };
  }, [map, measurePoints]);

  // Imported GeoJSON / KML / GPX lines & polygons in 2D mode
  useEffect(() => {
    if (!map) return;
    importedShapesRef.current.forEach((s) => s.setMap(null));
    importedShapesRef.current = [];
    for (const layer of importedGeo) {
      for (const f of layer.data.features) {
        if (f.geometry.type === 'LineString') {
          const path = toLatLngPath(f.geometry.coordinates);
          if (path.length >= 2) {
            importedShapesRef.current.push(
              new google.maps.Polyline({
                map,
                path,
                strokeColor: '#e879f9',
                strokeOpacity: 0.95,
                strokeWeight: 3.5,
                clickable: false,
                zIndex: 14,
              }),
            );
          }
        } else if (f.geometry.type === 'Polygon' && f.geometry.coordinates[0]) {
          const paths = toLatLngPath(f.geometry.coordinates[0]);
          if (paths.length >= 3) {
            importedShapesRef.current.push(
              new google.maps.Polygon({
                map,
                paths,
                strokeColor: '#e879f9',
                strokeOpacity: 0.9,
                strokeWeight: 2,
                fillColor: '#e879f9',
                fillOpacity: 0.2,
                clickable: false,
                zIndex: 13,
              }),
            );
          }
        }
      }
    }
    return () => {
      importedShapesRef.current.forEach((s) => s.setMap(null));
      importedShapesRef.current = [];
    };
  }, [map, importedGeo]);

  // Live precipitation radar tile overlay (RainViewer) in Google 2D mode
  useEffect(() => {
    if (!map) return;
    const overlays = map.overlayMapTypes;
    const clearRadar = () => {
      for (let i = overlays.getLength() - 1; i >= 0; i--) {
        const item = overlays.getAt(i);
        if (item && (item as unknown as { name?: string }).name === 'tn-radar') {
          overlays.removeAt(i);
        }
      }
    };
    clearRadar();
    if (!radarTileUrl) return;
    const radarType = new google.maps.ImageMapType({
      name: 'tn-radar',
      tileSize: new google.maps.Size(256, 256),
      opacity: radarOpacity,
      maxZoom: 7,
      getTileUrl: (coord, zoom) => {
        if (!coord || zoom < 0 || zoom > 7) return '';
        const maxTile = 1 << zoom;
        if (coord.y < 0 || coord.y >= maxTile) return '';
        const x = ((coord.x % maxTile) + maxTile) % maxTile;
        return radarTileUrl
          .replace('{z}', String(zoom))
          .replace('{x}', String(x))
          .replace('{y}', String(coord.y));
      },
    });
    overlays.push(radarType);
    return clearRadar;
  }, [map, radarTileUrl, radarOpacity]);

  return null;
}

interface Google2DBridgeProps {
  onControllerReady: (controller: EarthCameraController) => void;
  onTileStatus: (loading: boolean, error: string | null) => void;
  onCursorMove: (lat: number, lng: number) => void;
}

/** Exposes unified camera control & loading status for the Google 2D Maps view. */
function Google2DCameraBridge({
  onControllerReady,
  onTileStatus,
  onCursorMove,
}: Google2DBridgeProps) {
  const map = useMap();
  const callbacksRef = useRef({ onControllerReady, onTileStatus, onCursorMove });
  callbacksRef.current = { onControllerReady, onTileStatus, onCursorMove };

  useEffect(() => {
    if (!map) return;

    callbacksRef.current.onTileStatus(true, null);

    const tilesListener = map.addListener('tilesloaded', () => {
      callbacksRef.current.onTileStatus(false, null);
    });
    const idleListener = map.addListener('idle', () => {
      callbacksRef.current.onTileStatus(false, null);
    });
    const moveListener = map.addListener('mousemove', (e: google.maps.MapMouseEvent) => {
      if (e.latLng) {
        callbacksRef.current.onCursorMove(e.latLng.lat(), e.latLng.lng());
      }
    });

    const controller: EarthCameraController = {
      flyTo: ({ lat, lng, zoom, bearing }) => {
        map.panTo({ lat, lng });
        if (zoom !== undefined) map.setZoom(Math.max(2, Math.min(20, zoom)));
        if (bearing !== undefined && typeof map.setHeading === 'function') {
          map.setHeading(bearing);
        }
      },
      easeTo: ({ lat, lng, zoom, bearing }) => {
        if (lat !== undefined && lng !== undefined) map.panTo({ lat, lng });
        if (zoom !== undefined) map.setZoom(Math.max(2, Math.min(20, zoom)));
        if (bearing !== undefined && typeof map.setHeading === 'function') {
          map.setHeading(bearing);
        }
      },
      jumpTo: ({ lat, lng, zoom, bearing }) => {
        if (typeof map.moveCamera === 'function') {
          const curCenter = map.getCenter();
          map.moveCamera({
            center:
              lat !== undefined && lng !== undefined
                ? { lat, lng }
                : curCenter
                  ? { lat: curCenter.lat(), lng: curCenter.lng() }
                  : undefined,
            zoom: zoom !== undefined ? Math.max(2, Math.min(20, zoom)) : undefined,
            heading: bearing,
          });
        } else {
          if (lat !== undefined && lng !== undefined) map.setCenter({ lat, lng });
          if (zoom !== undefined) map.setZoom(Math.max(2, Math.min(20, zoom)));
        }
      },
      fitBounds: ({ west, south, east, north, paddingPx = 72, maxZoom = 17 }) => {
        map.fitBounds({ west, south, east, north }, paddingPx);
        const z = map.getZoom();
        if (typeof z === 'number' && z > maxZoom) {
          map.setZoom(maxZoom);
        }
      },
      zoomIn: () => {
        const z = map.getZoom() ?? 3;
        map.setZoom(Math.min(20, z + 1));
      },
      zoomOut: () => {
        const z = map.getZoom() ?? 3;
        map.setZoom(Math.max(2, z - 1));
      },
      getZoom: () => map.getZoom() ?? 3,
      getBounds: () => {
        const b = map.getBounds();
        if (!b) return null;
        const sw = b.getSouthWest();
        const ne = b.getNorthEast();
        return {
          south: sw.lat(),
          west: sw.lng(),
          north: ne.lat(),
          east: ne.lng(),
        };
      },
    };

    callbacksRef.current.onControllerReady(controller);

    return () => {
      tilesListener.remove();
      idleListener.remove();
      moveListener.remove();
    };
  }, [map]);

  return null;
}

export default function GoogleEarthViewport({
  apiKey,
  layers,
  initialCamera,
  routes,
  selectedRouteIndex,
  origin,
  destination,
  waypoints = [],
  importedGeo = [],
  radarTileUrl = null,
  radarOpacity = 0.65,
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
  onControllerReady,
  on3DUnavailable,
  onAuthOrQuotaError,
}: GoogleEarthViewportProps) {
  const map3dRef = useRef<Map3DRef | null>(null);
  const lastCamRef = useRef<UnifiedCameraState>(initialCamera);
  const webgl2Available = useMemo(() => supportsWebGL2(), []);
  const [map3dFailed, setMap3dFailed] = useState(false);

  const use3D = layers.is3DGlobe && webgl2Available && !map3dFailed;

  // Inform parent honestly if 3D photorealistic rendering is unavailable in this browser
  useEffect(() => {
    if (layers.is3DGlobe && !webgl2Available) {
      on3DUnavailable?.('WebGL2 is unavailable in this browser. Switched to Google Maps 2D Satellite view.');
    }
  }, [layers.is3DGlobe, webgl2Available, on3DUnavailable]);

  // Compute GPS accuracy ring polygon points (shared between 3D & 2D)
  const gpsRingPath = useMemo<google.maps.LatLngLiteral[]>(() => {
    if (liveGps.lat === null || liveGps.lng === null) return [];
    const poly = buildAccuracyCirclePolygon(liveGps.lat, liveGps.lng, liveGps.accuracyM ?? 25, 40);
    return toLatLngPath(poly.geometry.coordinates[0] ?? []);
  }, [liveGps.lat, liveGps.lng, liveGps.accuracyM]);

  // Location history path
  const historyPath = useMemo<google.maps.LatLngLiteral[]>(() => {
    if (!layers.showLocationHistory || historyPoints.length < 2) return [];
    return [...historyPoints].reverse().map((pt) => ({ lat: pt.lat, lng: pt.lng }));
  }, [layers.showLocationHistory, historyPoints]);

  // Register Google 3D camera controller
  const bind3DController = useCallback(
    (handle: Map3DRef | null) => {
      map3dRef.current = handle;
      if (!handle) return;

      const controller: EarthCameraController = {
        flyTo: ({ lat, lng, zoom, pitch, bearing, durationMs = 1500 }) => {
          const el = map3dRef.current?.map3d;
          const targetZoom = zoom ?? lastCamRef.current.zoom;
          const range = zoomToRangeMeters(targetZoom);
          const tilt =
            pitch !== undefined
              ? Math.max(0, Math.min(82, pitch))
              : lastCamRef.current.pitch;
          const heading = normalizeHeadingDeg(bearing ?? lastCamRef.current.bearing);

          if (map3dRef.current?.flyCameraTo) {
            map3dRef.current.flyCameraTo({
              endCamera: {
                center: { lat, lng, altitude: 0 },
                range,
                tilt,
                heading,
              },
              durationMillis: durationMs,
            });
          } else if (el) {
            el.center = { lat, lng, altitude: 0 };
            el.range = range;
            el.tilt = tilt;
            el.heading = heading;
          }
        },
        easeTo: ({ lat, lng, zoom, pitch, bearing, durationMs = 450 }) => {
          const el = map3dRef.current?.map3d;
          const cur = lastCamRef.current;
          const targetLat = lat ?? el?.center?.lat ?? cur.lat;
          const targetLng = lng ?? el?.center?.lng ?? cur.lng;
          const range =
            zoom !== undefined
              ? zoomToRangeMeters(zoom)
              : el?.range ?? zoomToRangeMeters(cur.zoom);
          const tilt =
            pitch !== undefined
              ? Math.max(0, Math.min(82, pitch))
              : el?.tilt ?? cur.pitch;
          const heading = normalizeHeadingDeg(bearing ?? el?.heading ?? cur.bearing);

          if (map3dRef.current?.flyCameraTo) {
            map3dRef.current.flyCameraTo({
              endCamera: {
                center: { lat: targetLat, lng: targetLng, altitude: 0 },
                range,
                tilt,
                heading,
              },
              durationMillis: durationMs,
            });
          } else if (el) {
            el.center = { lat: targetLat, lng: targetLng, altitude: 0 };
            el.range = range;
            el.tilt = tilt;
            el.heading = heading;
          }
        },
        jumpTo: ({ lat, lng, zoom, pitch, bearing }) => {
          const el = map3dRef.current?.map3d;
          if (!el) return;
          if (lat !== undefined && lng !== undefined) {
            el.center = { lat, lng, altitude: el.center?.altitude ?? 0 };
          }
          if (zoom !== undefined) {
            el.range = zoomToRangeMeters(zoom);
          }
          if (pitch !== undefined) {
            el.tilt = Math.max(0, Math.min(82, pitch));
          }
          if (bearing !== undefined) {
            el.heading = normalizeHeadingDeg(bearing);
          }
        },
        fitBounds: ({ west, south, east, north, maxZoom = 16.5, durationMs = 1400 }) => {
          const midLat = (south + north) / 2;
          const midLng = (west + east) / 2;
          const range = Math.max(
            zoomToRangeMeters(maxZoom),
            boundsToRangeMeters(west, south, east, north),
          );
          map3dRef.current?.flyCameraTo({
            endCamera: {
              center: { lat: midLat, lng: midLng, altitude: 0 },
              range,
              tilt: range < 4000 ? 48 : 22,
              heading: 0,
            },
            durationMillis: durationMs,
          });
        },
        zoomIn: (durationMs = 300) => {
          const el = map3dRef.current?.map3d;
          const curRange = el?.range ?? zoomToRangeMeters(lastCamRef.current.zoom);
          const nextRange = Math.max(80, curRange * 0.56);
          if (el && map3dRef.current?.flyCameraTo) {
            map3dRef.current.flyCameraTo({
              endCamera: {
                center: el.center ?? { lat: lastCamRef.current.lat, lng: lastCamRef.current.lng, altitude: 0 },
                range: nextRange,
                tilt: el.tilt ?? lastCamRef.current.pitch,
                heading: el.heading ?? lastCamRef.current.bearing,
              },
              durationMillis: durationMs,
            });
          } else if (el) {
            el.range = nextRange;
          }
        },
        zoomOut: (durationMs = 300) => {
          const el = map3dRef.current?.map3d;
          const curRange = el?.range ?? zoomToRangeMeters(lastCamRef.current.zoom);
          const nextRange = Math.min(35_000_000, curRange * 1.78);
          if (el && map3dRef.current?.flyCameraTo) {
            map3dRef.current.flyCameraTo({
              endCamera: {
                center: el.center ?? { lat: lastCamRef.current.lat, lng: lastCamRef.current.lng, altitude: 0 },
                range: nextRange,
                tilt: nextRange > 2_000_000 ? 0 : el.tilt ?? lastCamRef.current.pitch,
                heading: el.heading ?? lastCamRef.current.bearing,
              },
              durationMillis: durationMs,
            });
          } else if (el) {
            el.range = nextRange;
          }
        },
        getZoom: () => {
          const el = map3dRef.current?.map3d;
          if (el?.range && Number.isFinite(el.range)) {
            return rangeMetersToZoom(el.range);
          }
          return lastCamRef.current.zoom;
        },
        getBounds: () => {
          const el = map3dRef.current?.map3d;
          const lat = el?.center?.lat ?? lastCamRef.current.lat;
          const lng = el?.center?.lng ?? lastCamRef.current.lng;
          const zoom = el?.range ? rangeMetersToZoom(el.range) : lastCamRef.current.zoom;
          const spanLat = Math.min(75, 180 / Math.pow(2, Math.max(1, zoom - 1)));
          const spanLng = Math.min(170, 360 / Math.pow(2, Math.max(1, zoom - 1)));
          return {
            south: Math.max(-85, lat - spanLat / 2),
            north: Math.min(85, lat + spanLat / 2),
            west: lng - spanLng / 2,
            east: lng + spanLng / 2,
          };
        },
        flyAround: ({
          lat,
          lng,
          rangeM,
          tiltDeg = 60,
          headingDeg,
          durationMs = 24_000,
          repeatCount = 1,
        }) => {
          const el = map3dRef.current?.map3d;
          const activeRange =
            rangeM ?? Math.min(8000, Math.max(600, el?.range ?? zoomToRangeMeters(lastCamRef.current.zoom)));
          map3dRef.current?.flyCameraAround({
            camera: {
              center: { lat, lng, altitude: 0 },
              range: activeRange,
              tilt: Math.max(30, Math.min(78, tiltDeg)),
              heading: normalizeHeadingDeg(headingDeg ?? el?.heading ?? lastCamRef.current.bearing),
            },
            durationMillis: durationMs,
            repeatCount,
          });
        },
        stopAnimation: () => {
          map3dRef.current?.stopCameraAnimation();
        },
      };

      onControllerReady(controller);
    },
    [onControllerReady],
  );

  // Sync camera state changes from Map3D
  const handle3DCameraChange = useCallback(
    (ev: Map3DCameraChangedEvent) => {
      const { center, range, tilt, heading } = ev.detail;
      const next: UnifiedCameraState = {
        lat: center?.lat ?? lastCamRef.current.lat,
        lng: center?.lng ?? lastCamRef.current.lng,
        zoom: rangeMetersToZoom(range ?? zoomToRangeMeters(lastCamRef.current.zoom)),
        pitch: tilt ?? 0,
        bearing: heading ?? 0,
      };
      lastCamRef.current = next;
      onCameraChange(next);
    },
    [onCameraChange],
  );

  const handle3DSteadyChange = useCallback(
    (ev: Map3DSteadyChangeEvent) => {
      onTileStatus(!ev.detail.isSteady, null);
    },
    [onTileStatus],
  );

  const handle3DClick = useCallback(
    (ev: Map3DClickEvent) => {
      const pos = ev.detail.position;
      if (!pos) return;
      onMapClick(pos.lat, pos.lng, null);
    },
    [onMapClick],
  );

  const handle3DError = useCallback(() => {
    setMap3dFailed(true);
    onTileStatus(false, 'Photorealistic 3D is unavailable here — using Google 2D Satellite imagery.');
    on3DUnavailable?.('Photorealistic 3D Maps could not initialize in this view. Switched to Google Maps 2D Satellite imagery.');
  }, [onTileStatus, on3DUnavailable]);

  // Sync camera state changes from Google Maps 2D
  const handle2DCameraChange = useCallback(
    (ev: MapCameraChangedEvent) => {
      const { center, zoom, heading, tilt } = ev.detail;
      const next: UnifiedCameraState = {
        lat: center.lat,
        lng: center.lng,
        zoom,
        pitch: tilt ?? 0,
        bearing: heading ?? 0,
      };
      lastCamRef.current = next;
      onCameraChange(next);
    },
    [onCameraChange],
  );

  const handle2DClick = useCallback(
    (ev: MapMouseEvent) => {
      const ll = ev.detail.latLng;
      if (!ll) return;
      onMapClick(ll.lat, ll.lng, null);
    },
    [onMapClick],
  );

  // Choose Google Map3D rendering mode cleanly
  const map3DMode = useMemo(() => {
    if (layers.baseStyle === 'standard' || layers.baseStyle === 'terrain') {
      return MapMode.ROADMAP;
    }
    if (layers.baseStyle === 'hybrid' || layers.showLabels) {
      return MapMode.HYBRID;
    }
    return MapMode.SATELLITE;
  }, [layers.baseStyle, layers.showLabels]);

  // Choose Google 2D mapTypeId cleanly
  const map2DTypeId = useMemo(() => {
    if (layers.baseStyle === 'terrain') return 'terrain';
    if (layers.baseStyle === 'standard') return 'roadmap';
    if (layers.baseStyle === 'hybrid' || layers.showLabels) return 'hybrid';
    return 'satellite';
  }, [layers.baseStyle, layers.showLabels]);

  // Capture initial props once per 3D/2D mount so switching modes preserves camera seamlessly
  const mountCam = lastCamRef.current;

  return (
    <APIProvider
      apiKey={apiKey}
      libraries={['maps3d', 'marker']}
      language="en"
      region="US"
      onError={(err) => {
        const msg = String(err ?? '');
        if (msg.includes('Quota') || msg.includes('Auth')) {
          onAuthOrQuotaError?.();
        }
        onTileStatus(false, 'Unable to load Google Maps Platform tiles. Check your connection or API quota.');
      }}
    >
      <div
        className={`relative h-full w-full overflow-hidden bg-[#05030b] ${
          measureActive ? 'cursor-crosshair' : ''
        }`}
      >
        {use3D ? (
          <Map3D
            ref={bind3DController}
            id="omnivex-google-map-3d"
            mode={map3DMode}
            gestureHandling={GestureHandling.GREEDY}
            defaultUIHidden
            defaultLabelsDisabled={!layers.showLabels}
            defaultCenter={{ lat: mountCam.lat, lng: mountCam.lng, altitude: 0 }}
            defaultRange={zoomToRangeMeters(mountCam.zoom)}
            defaultTilt={Math.max(0, Math.min(82, mountCam.pitch))}
            defaultHeading={normalizeHeadingDeg(mountCam.bearing)}
            defaultRoll={0}
            internalUsageAttributionIds={GMP_ATTRIBUTION_IDS}
            style={{ width: '100%', height: '100%', display: 'block' }}
            onCameraChanged={handle3DCameraChange}
            onSteadyChange={handle3DSteadyChange}
            onClick={handle3DClick}
            onError={handle3DError}
          >
            {/* Active & alternate navigation routes in 3D */}
            {routes.map((route, idx) => {
              const path = toLatLngPath(route.geometry.coordinates);
              if (path.length < 2) return null;
              const isSelected = idx === selectedRouteIndex;
              return (
                <Polyline3D
                  key={route.id || `route-${idx}`}
                  path={path}
                  strokeColor={isSelected ? '#a855f7' : '#64748bcc'}
                  outerColor={isSelected ? '#2e1065' : '#0f172a88'}
                  strokeWidth={isSelected ? 9 : 6}
                  outerWidth={isSelected ? 0.35 : 0.2}
                  altitudeMode={AltitudeMode.CLAMP_TO_GROUND}
                  drawsOccludedSegments
                  geodesic
                  onClick={!isSelected ? () => onSelectRoute(idx) : undefined}
                />
              );
            })}

            {/* Location history trail */}
            {historyPath.length >= 2 && (
              <Polyline3D
                path={historyPath}
                strokeColor="#a78bfa"
                strokeWidth={4}
                altitudeMode={AltitudeMode.CLAMP_TO_GROUND}
                drawsOccludedSegments
                geodesic
              />
            )}

            {/* Measurement path & polygon */}
            {measurePoints.length >= 2 && (
              <Polyline3D
                path={measurePoints.map((p) => ({ lat: p.lat, lng: p.lng }))}
                strokeColor="#fbbf24"
                strokeWidth={4.5}
                altitudeMode={AltitudeMode.CLAMP_TO_GROUND}
                drawsOccludedSegments
                geodesic
              />
            )}
            {measurePoints.length >= 3 && (
              <Polygon3D
                path={measurePoints.map((p) => ({ lat: p.lat, lng: p.lng }))}
                strokeColor="#fbbf24cc"
                strokeWidth={2}
                fillColor="#f59e0b38"
                altitudeMode={AltitudeMode.CLAMP_TO_GROUND}
                drawsOccludedSegments={false}
                geodesic
              />
            )}
            {measurePoints.map((p, idx) => (
              <Marker3D
                key={`m-${idx}`}
                position={{ lat: p.lat, lng: p.lng }}
                altitudeMode={AltitudeMode.CLAMP_TO_GROUND}
                collisionBehavior={CollisionBehavior.REQUIRED}
              >
                <Pin background="#f59e0b" borderColor="#0f172a" glyphColor="#0f172a" scale={0.75} />
              </Marker3D>
            ))}

            {/* GPS accuracy ring & current position */}
            {gpsRingPath.length >= 3 && (
              <Polygon3D
                path={gpsRingPath}
                strokeColor="#d8b4fecc"
                strokeWidth={2}
                fillColor="#a855f72e"
                altitudeMode={AltitudeMode.CLAMP_TO_GROUND}
                drawsOccludedSegments={false}
                geodesic
              />
            )}
            {liveGps.lat !== null && liveGps.lng !== null && (
              <Marker3D
                position={{ lat: liveGps.lat, lng: liveGps.lng }}
                label={liveGps.source === 'ip' ? 'Approx. Area' : 'My Location'}
                altitudeMode={AltitudeMode.CLAMP_TO_GROUND}
                collisionBehavior={CollisionBehavior.REQUIRED}
              >
                <Pin background="#a855f7" borderColor="#ffffff" glyphColor="#ffffff" scale={0.95} />
              </Marker3D>
            )}

            {/* Imported KML / GeoJSON / GPX overlays in 3D */}
            {importedGeo.flatMap((layer) =>
              layer.data.features.map((f, fIdx) => {
                if (f.geometry.type === 'LineString') {
                  const path = toLatLngPath(f.geometry.coordinates);
                  if (path.length < 2) return null;
                  return (
                    <Polyline3D
                      key={`imp-ln-${layer.id}-${fIdx}`}
                      path={path}
                      strokeColor="#e879f9"
                      strokeWidth={4}
                      altitudeMode={AltitudeMode.CLAMP_TO_GROUND}
                      drawsOccludedSegments
                      geodesic
                    />
                  );
                }
                if (f.geometry.type === 'Polygon' && f.geometry.coordinates[0]) {
                  const path = toLatLngPath(f.geometry.coordinates[0]);
                  if (path.length < 3) return null;
                  return (
                    <Polygon3D
                      key={`imp-pg-${layer.id}-${fIdx}`}
                      path={path}
                      strokeColor="#e879f9e6"
                      strokeWidth={2}
                      fillColor="#e879f933"
                      altitudeMode={AltitudeMode.CLAMP_TO_GROUND}
                      drawsOccludedSegments={false}
                      geodesic
                    />
                  );
                }
                if (f.geometry.type === 'Point') {
                  const [pLng, pLat] = f.geometry.coordinates;
                  if (!Number.isFinite(pLat) || !Number.isFinite(pLng)) return null;
                  return (
                    <Marker3D
                      key={`imp-pt-${layer.id}-${fIdx}`}
                      position={{ lat: pLat, lng: pLng }}
                      label={typeof f.properties?.['name'] === 'string' ? f.properties['name'] : undefined}
                      altitudeMode={AltitudeMode.CLAMP_TO_GROUND}
                    >
                      <Pin background="#e879f9" borderColor="#2e1065" glyphColor="#2e1065" scale={0.75} />
                    </Marker3D>
                  );
                }
                return null;
              }),
            )}

            {/* Intermediate Route Waypoints */}
            {waypoints.map((wp, idx) => (
              <Marker3D
                key={`wp-${idx}`}
                position={{ lat: wp.lat, lng: wp.lng }}
                label={wp.label || `Stop ${idx + 1}`}
                altitudeMode={AltitudeMode.CLAMP_TO_GROUND}
                collisionBehavior={CollisionBehavior.REQUIRED}
              >
                <Pin background="#c084fc" borderColor="#ffffff" glyphColor="#090414" glyphText={String(idx + 1)} scale={0.85} />
              </Marker3D>
            ))}

            {/* Live ISS orbital satellite marker */}
            {issPosition && (
              <Marker3D
                position={{ lat: issPosition.lat, lng: issPosition.lng, altitude: 8000 }}
                label={`ISS · ${issPosition.altitudeKm} km`}
                altitudeMode={AltitudeMode.RELATIVE_TO_GROUND}
                collisionBehavior={CollisionBehavior.REQUIRED}
              >
                <Pin background="#e879f9" borderColor="#ffffff" glyphColor="#090414" glyphText="ISS" scale={1.05} />
              </Marker3D>
            )}

            {/* Tracked Mobile Device Beacon + Live Trail */}
            {trackedBeacon?.trail && trackedBeacon.trail.length >= 2 && (
              <Polyline3D
                path={trackedBeacon.trail.map((p) => ({ lat: p.lat, lng: p.lng }))}
                strokeColor="#10b981"
                strokeWidth={4}
                altitudeMode={AltitudeMode.CLAMP_TO_GROUND}
                drawsOccludedSegments
                geodesic
              />
            )}
            {trackedBeacon?.latest && (
              <Marker3D
                position={{ lat: trackedBeacon.latest.lat, lng: trackedBeacon.latest.lng }}
                label={trackedBeacon.label}
                altitudeMode={AltitudeMode.CLAMP_TO_GROUND}
                collisionBehavior={CollisionBehavior.REQUIRED}
              >
                <Pin background="#10b981" borderColor="#ffffff" glyphColor="#ffffff" scale={1.05} />
              </Marker3D>
            )}

            {/* Route origin & destination */}
            {origin && (
              <Marker3D
                position={{ lat: origin.lat, lng: origin.lng }}
                label={origin.label || 'Origin'}
                altitudeMode={AltitudeMode.CLAMP_TO_GROUND}
                collisionBehavior={CollisionBehavior.REQUIRED}
              >
                <Pin background="#22c55e" borderColor="#ffffff" glyphColor="#ffffff" glyphText="A" />
              </Marker3D>
            )}
            {destination && (
              <Marker3D
                position={{ lat: destination.lat, lng: destination.lng }}
                label={destination.label || 'Destination'}
                altitudeMode={AltitudeMode.CLAMP_TO_GROUND}
                collisionBehavior={CollisionBehavior.REQUIRED}
              >
                <Pin background="#ef4444" borderColor="#ffffff" glyphColor="#ffffff" glyphText="B" />
              </Marker3D>
            )}

            {/* Nearby POIs */}
            {nearbyPois.map((poi) => (
              <Marker3D
                key={`poi-${poi.id}`}
                position={{ lat: poi.lat, lng: poi.lng }}
                title={poi.name}
                altitudeMode={AltitudeMode.CLAMP_TO_GROUND}
                onClick={() => onSelectPoi(poi)}
              >
                <Pin background="#10b981" borderColor="#090414" glyphColor="#ffffff" scale={0.85} />
              </Marker3D>
            ))}

            {/* Custom saved markers */}
            {layers.showCustomMarkers &&
              customMarkers.map((m) => (
                <Marker3D
                  key={`cm-${m.id}`}
                  position={{ lat: m.lat, lng: m.lng }}
                  label={m.title}
                  title={m.title}
                  altitudeMode={AltitudeMode.CLAMP_TO_GROUND}
                  collisionBehavior={CollisionBehavior.REQUIRED_AND_HIDES_OPTIONAL}
                  onClick={() => onSelectCustomMarker(m)}
                >
                  <Pin
                    background={hexWithAlpha(m.color || '#a855f7', 'ff')}
                    borderColor="#ffffff"
                    glyphColor="#ffffff"
                    scale={0.95}
                  />
                </Marker3D>
              ))}

            {/* Shared user positions */}
            {layers.showSharedUsers &&
              sharedUsers
                .filter((u) => u.lastLat !== null && u.lastLng !== null)
                .map((u) => (
                  <Marker3D
                    key={`su-${u.id}`}
                    position={{ lat: u.lastLat!, lng: u.lastLng! }}
                    label={u.shareLabel || u.displayName || u.email || 'Shared user'}
                    altitudeMode={AltitudeMode.CLAMP_TO_GROUND}
                    collisionBehavior={CollisionBehavior.REQUIRED}
                  >
                    <Pin background="#f97316" borderColor="#ffffff" glyphColor="#ffffff" scale={0.95} />
                  </Marker3D>
                ))}

            {/* Selected place pin */}
            {selectedPlace && (
              <Marker3D
                position={{ lat: selectedPlace.lat, lng: selectedPlace.lng }}
                label={selectedPlace.name}
                altitudeMode={AltitudeMode.CLAMP_TO_GROUND}
                collisionBehavior={CollisionBehavior.REQUIRED}
              >
                <Pin background="#c084fc" borderColor="#2e1065" glyphColor="#2e1065" scale={1.1} />
              </Marker3D>
            )}
          </Map3D>
        ) : (
          <GoogleMap2D
            mapId="DEMO_MAP_ID"
            defaultCenter={{ lat: mountCam.lat, lng: mountCam.lng }}
            defaultZoom={Math.max(2, Math.min(20, mountCam.zoom))}
            defaultHeading={mountCam.bearing}
            mapTypeId={map2DTypeId}
            tilt={0}
            gestureHandling="greedy"
            disableDefaultUI
            internalUsageAttributionIds={GMP_ATTRIBUTION_IDS}
            style={{ width: '100%', height: '100%' }}
            onCameraChanged={handle2DCameraChange}
            onClick={handle2DClick}
          >
            <Google2DCameraBridge
              onControllerReady={onControllerReady}
              onTileStatus={onTileStatus}
              onCursorMove={onCursorMove}
            />
            <Google2DVectorOverlays
              routes={routes}
              selectedRouteIndex={selectedRouteIndex}
              showHistory={layers.showLocationHistory}
              historyPoints={historyPoints}
              gpsRingPath={gpsRingPath}
              measurePoints={measurePoints}
              importedGeo={importedGeo}
              radarTileUrl={layers.showRadar ? radarTileUrl : null}
              radarOpacity={layers.radarOpacity}
              onSelectRoute={onSelectRoute}
            />

            {/* Imported GeoJSON / KML / GPX points */}
            {importedGeo.flatMap((layer) =>
              layer.data.features.map((f, fIdx) => {
                if (f.geometry.type !== 'Point') return null;
                const [pLng, pLat] = f.geometry.coordinates;
                if (!Number.isFinite(pLat) || !Number.isFinite(pLng)) return null;
                return (
                  <AdvancedMarker
                    key={`imp2d-${layer.id}-${fIdx}`}
                    position={{ lat: pLat, lng: pLng }}
                    title={typeof f.properties?.['name'] === 'string' ? f.properties['name'] : layer.name}
                  >
                    <Pin background="#e879f9" borderColor="#2e1065" glyphColor="#2e1065" scale={0.7} />
                  </AdvancedMarker>
                );
              }),
            )}

            {/* Intermediate Waypoints */}
            {waypoints.map((wp, idx) => (
              <AdvancedMarker key={`wp2d-${idx}`} position={{ lat: wp.lat, lng: wp.lng }} title={wp.label || `Stop ${idx + 1}`}>
                <Pin background="#c084fc" borderColor="#ffffff" glyphColor="#090414" glyphText={String(idx + 1)} scale={0.85} />
              </AdvancedMarker>
            ))}

            {/* Measurement vertices */}
            {measurePoints.map((p, idx) => (
              <AdvancedMarker key={`m2d-${idx}`} position={{ lat: p.lat, lng: p.lng }}>
                <Pin background="#f59e0b" borderColor="#0f172a" glyphColor="#0f172a" scale={0.65} />
              </AdvancedMarker>
            ))}

            {/* Live ISS marker (2D) */}
            {issPosition && (
              <AdvancedMarker
                position={{ lat: issPosition.lat, lng: issPosition.lng }}
                title={`ISS · ${issPosition.altitudeKm} km · ${issPosition.velocityKmh.toLocaleString()} km/h`}
              >
                <Pin background="#e879f9" borderColor="#ffffff" glyphColor="#090414" glyphText="ISS" scale={0.95} />
              </AdvancedMarker>
            )}

            {/* Tracked Mobile Device marker (2D) */}
            {trackedBeacon?.latest && (
              <AdvancedMarker
                position={{ lat: trackedBeacon.latest.lat, lng: trackedBeacon.latest.lng }}
                title={trackedBeacon.label}
              >
                <Pin background="#10b981" borderColor="#ffffff" glyphColor="#ffffff" scale={0.95} />
              </AdvancedMarker>
            )}

            {/* Live GPS marker */}
            {liveGps.lat !== null && liveGps.lng !== null && (
              <AdvancedMarker
                position={{ lat: liveGps.lat, lng: liveGps.lng }}
                title={liveGps.source === 'ip' ? 'Approximate Area' : 'My Location'}
              >
                <Pin background="#a855f7" borderColor="#ffffff" glyphColor="#ffffff" scale={0.85} />
              </AdvancedMarker>
            )}

            {/* Route origin & destination */}
            {origin && (
              <AdvancedMarker position={{ lat: origin.lat, lng: origin.lng }} title={origin.label || 'Origin'}>
                <Pin background="#22c55e" borderColor="#ffffff" glyphColor="#ffffff" glyphText="A" />
              </AdvancedMarker>
            )}
            {destination && (
              <AdvancedMarker
                position={{ lat: destination.lat, lng: destination.lng }}
                title={destination.label || 'Destination'}
              >
                <Pin background="#ef4444" borderColor="#ffffff" glyphColor="#ffffff" glyphText="B" />
              </AdvancedMarker>
            )}

            {/* Nearby POIs */}
            {nearbyPois.map((poi) => (
              <AdvancedMarker
                key={`poi2d-${poi.id}`}
                position={{ lat: poi.lat, lng: poi.lng }}
                title={poi.name}
                onClick={() => onSelectPoi(poi)}
              >
                <Pin background="#10b981" borderColor="#090414" glyphColor="#ffffff" scale={0.8} />
              </AdvancedMarker>
            ))}

            {/* Custom saved markers */}
            {layers.showCustomMarkers &&
              customMarkers.map((m) => (
                <AdvancedMarker
                  key={`cm2d-${m.id}`}
                  position={{ lat: m.lat, lng: m.lng }}
                  title={m.title}
                  onClick={() => onSelectCustomMarker(m)}
                >
                  <Pin
                    background={hexWithAlpha(m.color || '#a855f7', 'ff')}
                    borderColor="#ffffff"
                    glyphColor="#ffffff"
                    scale={0.9}
                  />
                </AdvancedMarker>
              ))}

            {/* Shared user positions */}
            {layers.showSharedUsers &&
              sharedUsers
                .filter((u) => u.lastLat !== null && u.lastLng !== null)
                .map((u) => (
                  <AdvancedMarker
                    key={`su2d-${u.id}`}
                    position={{ lat: u.lastLat!, lng: u.lastLng! }}
                    title={u.shareLabel || u.displayName || u.email || 'Shared user'}
                  >
                    <Pin background="#f97316" borderColor="#ffffff" glyphColor="#ffffff" scale={0.9} />
                  </AdvancedMarker>
                ))}

            {/* Selected place marker */}
            {selectedPlace && (
              <AdvancedMarker
                position={{ lat: selectedPlace.lat, lng: selectedPlace.lng }}
                title={selectedPlace.name}
              >
                <Pin background="#c084fc" borderColor="#2e1065" glyphColor="#2e1065" scale={1.05} />
              </AdvancedMarker>
            )}
          </GoogleMap2D>
        )}
      </div>
    </APIProvider>
  );
}
