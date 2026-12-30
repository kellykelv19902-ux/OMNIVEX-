import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Bookmark,
  Check,
  Clock,
  Compass,
  Globe,
  Info,
  Layers,
  Loader2,
  LocateFixed,
  Minus,
  Pause,
  Pentagon,
  Play,
  Plus,
  RotateCcw,
  Ruler,
  Search,
  Settings,
  Square,
  Undo2,
  LayoutDashboard,
  User as UserIcon,
  X,
} from 'lucide-react';
import EarthViewport from './components/EarthViewport.tsx';
import GoogleEarthViewport from './components/GoogleEarthViewport.tsx';
import type { EarthCameraController, UnifiedCameraState } from './map/cameraBridge.ts';
import SearchPanel from './components/SearchPanel.tsx';
import DirectionsPanel from './components/DirectionsPanel.tsx';
import LayersPanel from './components/LayersPanel.tsx';
import GpsSharingPanel from './components/GpsSharingPanel.tsx';
import PlacesPanel from './components/PlacesPanel.tsx';
import PlaceInspector from './components/PlaceInspector.tsx';
import SettingsPanel from './components/SettingsPanel.tsx';
import StreetLevelViewer from './components/StreetLevelViewer.tsx';
import AttributionModal from './components/AttributionModal.tsx';
import SolarNeighborView from './components/SolarNeighborView.tsx';
import SpaceTrackModal from './components/SpaceTrackModal.tsx';
import SecurityCenterModal from './components/SecurityCenterModal.tsx';
import { CommandSuite } from './components/command/CommandSuite.tsx';
import { useOmnivexSocket, type SocketEventMessage } from './hooks/useOmnivexSocket.ts';
import { fetchGeofenceZones, fetchRegisteredDevices } from './lib/platformApi.ts';
import {
  analyzeDeviceTrail,
  formatDistanceKm,
  formatDurationShort,
  type TrailPoint,
} from './lib/tripAnalytics.ts';
import { OfflineIndicator } from './components/PWAInstallButton.tsx';
import { auth, logOut, signInWithGoogle } from './lib/firebase.ts';
import {
  authorizeShareEmail,
  computeRoutes,
  createDeviceBeacon,
  createMarker,
  deleteMarker,
  deleteSavedRoute,
  fetchElevation,
  fetchElevationProfile,
  fetchIssPosition,
  fetchLocationHistory,
  fetchMarkers,
  fetchMyProfile,
  fetchMyShares,
  fetchNearbyPois,
  fetchProviderStatus,
  fetchRadarFrames,
  fetchSavedRoutes,
  fetchSharedByToken,
  fetchSharedWithMe,
  fetchStreetImagery,
  fetchWeather,
  pollDeviceBeacon,
  pushHistoryPoints,
  pushLiveLocation,
  reverseGeocode,
  revokeDeviceBeacon,
  revokeShare,
  saveRouteToDb,
  searchLocations,
  secureServerLogout,
  updateSharingSettings,
  wipeLocationHistory,
} from './lib/api.ts';
import {
  formatArea,
  formatCoordDecimal,
  formatDistance,
  polygonAreaSqM,
  totalPathDistanceM,
} from './utils/geoMath.ts';
import type {
  BuildingSelection,
  CameraTour,
  CommandModuleId,
  ComputedRoute,
  CustomMarker,
  DeviceBeaconSession,
  DeviceBeaconState,
  ElevationProfileResponse,
  GeoJsonFeature,
  GeoJsonLineString,
  GeoJsonPolygon,
  GeoPoint,
  ImportedGeoLayer,
  IssPosition,
  LayerState,
  LiveGpsState,
  LocationHistoryPoint,
  LocationShare,
  LocationWeather,
  MapBaseStyle,
  PresetPlace,
  ProviderStatus,
  RadarFrame,
  SavedRoute,
  SearchResult,
  SharedUserPosition,
  SidebarTab,
  StreetImageryItem,
  StreetImageryResponse,
  TourStop,
  TravelMode,
  UserProfile,
} from './types/geo.ts';

const TRAFFIC_PROXY_TILE_URL = '/api/traffic-tiles/{z}/{x}/{y}';
const GOOGLE_MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() || '';

const COMMAND_MODULE_IDS: ReadonlySet<CommandModuleId> = new Set<CommandModuleId>([
  'overview',
  'explorer',
  'devices',
  'monitoring',
  'geofences',
  'analytics',
  'security',
  'alerts',
  'register',
  'users',
  'audit',
  'settings',
]);

function parseHashModule(): CommandModuleId | null {
  const raw = window.location.hash.replace(/^#\/?/, '').trim().toLowerCase();
  if (!raw || raw === 'explorer') return null;
  return COMMAND_MODULE_IDS.has(raw as CommandModuleId) ? (raw as CommandModuleId) : null;
}

function setModuleHash(mod: CommandModuleId | null): void {
  const nextHash = !mod || mod === 'explorer' ? '#/explorer' : `#/${mod}`;
  if (window.location.hash !== nextHash) {
    window.location.hash = nextHash;
  }
}

function createMapLibreController(map: MapLibreMap): EarthCameraController {
  return {
    flyTo: ({ lat, lng, zoom, pitch, bearing, durationMs = 1400 }) => {
      map.flyTo({
        center: [lng, lat],
        ...(zoom !== undefined ? { zoom } : {}),
        ...(pitch !== undefined ? { pitch } : {}),
        ...(bearing !== undefined ? { bearing } : {}),
        duration: durationMs,
      });
    },
    easeTo: ({ lat, lng, zoom, pitch, bearing, durationMs = 450 }) => {
      map.easeTo({
        ...(lat !== undefined && lng !== undefined ? { center: [lng, lat] as [number, number] } : {}),
        ...(zoom !== undefined ? { zoom } : {}),
        ...(pitch !== undefined ? { pitch } : {}),
        ...(bearing !== undefined ? { bearing } : {}),
        duration: durationMs,
      });
    },
    jumpTo: ({ lat, lng, zoom, pitch, bearing }) => {
      map.jumpTo({
        ...(lat !== undefined && lng !== undefined ? { center: [lng, lat] as [number, number] } : {}),
        ...(zoom !== undefined ? { zoom } : {}),
        ...(pitch !== undefined ? { pitch } : {}),
        ...(bearing !== undefined ? { bearing } : {}),
      });
    },
    fitBounds: ({ west, south, east, north, paddingPx = 72, maxZoom = 16.5, durationMs = 1400 }) => {
      map.fitBounds(
        [
          [west, south],
          [east, north],
        ],
        { padding: paddingPx, maxZoom, duration: durationMs },
      );
    },
    zoomIn: (durationMs = 250) => {
      map.zoomIn({ duration: durationMs });
    },
    zoomOut: (durationMs = 250) => {
      map.zoomOut({ duration: durationMs });
    },
    getZoom: () => map.getZoom(),
    getBounds: () => {
      const b = map.getBounds();
      return {
        south: b.getSouth(),
        west: b.getWest(),
        north: b.getNorth(),
        east: b.getEast(),
      };
    },
  };
}

export default function App() {
  const mapControllerRef = useRef<EarthCameraController | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const historyBufferRef = useRef<
    Array<{
      sessionId: string;
      lat: number;
      lng: number;
      accuracyM?: number | null;
      altitudeM?: number | null;
      speedMps?: number | null;
      headingDeg?: number | null;
    }>
  >([]);

  // UI & Layout state (start minimal so the full-screen 3D Earth takes center stage)
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<SidebarTab>('search');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showAttribution, setShowAttribution] = useState(false);
  const [showSolarView, setShowSolarView] = useState(false);
  const [securityCenterOpen, setSecurityCenterOpen] = useState(false);
  const [commandSuiteOpen, setCommandSuiteOpen] = useState(false);
  const [commandInitialModule, setCommandInitialModule] = useState<CommandModuleId>('overview');
  const [drawingZone, setDrawingZone] = useState(false);
  const [zoneDraftPoints, setZoneDraftPoints] = useState<GeoPoint[]>([]);
  const [draftZonePolygon, setDraftZonePolygon] = useState<{
    geometryJson: string;
    centerLat: number;
    centerLng: number;
  } | null>(null);
  const [commandRefreshTick, setCommandRefreshTick] = useState(0);

  // Sync Command Suite / Security Centre with URL hash (Back/Forward + refresh)
  useEffect(() => {
    const syncFromHash = () => {
      const mod = parseHashModule();
      if (!mod) {
        setCommandSuiteOpen(false);
        setSecurityCenterOpen(false);
      } else if (mod === 'security') {
        setCommandSuiteOpen(false);
        setSecurityCenterOpen(true);
      } else {
        setSecurityCenterOpen(false);
        setCommandInitialModule(mod);
        setCommandSuiteOpen(true);
      }
    };
    syncFromHash();
    window.addEventListener('hashchange', syncFromHash);
    return () => window.removeEventListener('hashchange', syncFromHash);
  }, []);
  const [registeredDevices, setRegisteredDevices] = useState<
    import('./types/geo.ts').RegisteredDeviceRecord[]
  >([]);
  const [mapGroupFilter, setMapGroupFilter] = useState<string>('all');
  const [geofenceZones, setGeofenceZones] = useState<
    import('./types/geo.ts').GeofenceZoneRecord[]
  >([]);
  const [plottedDeviceTrail, setPlottedDeviceTrail] = useState<{
    deviceName: string;
    points: TrailPoint[];
  } | null>(null);
  const [trailPlaybackIdx, setTrailPlaybackIdx] = useState(0);
  const [trailPlaying, setTrailPlaying] = useState(false);
  const [trailSpeed, setTrailSpeed] = useState<1 | 2 | 4 | 8>(1);
  const [spaceTrackOpen, setSpaceTrackOpen] = useState(false);
  const [spaceTrackTab, setSpaceTrackTab] = useState<'space' | 'device'>('space');
  const [issPosition, setIssPosition] = useState<IssPosition | null>(null);
  const [showIssOnMap, setShowIssOnMap] = useState(true);
  const [followIss, setFollowIss] = useState(false);
  const [beaconSession, setBeaconSession] = useState<DeviceBeaconSession | null>(null);
  const [beaconState, setBeaconState] = useState<DeviceBeaconState | null>(null);
  const [beaconCreating, setBeaconCreating] = useState(false);
  const [followBeacon, setFollowBeacon] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(false);
  const [isOrbiting, setIsOrbiting] = useState(false);

  // Listen for runtime Google Maps Platform quota/auth events
  useEffect(() => {
    const onQuotaExceeded = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  // Live real-time clock driving solar illumination & HUD readout
  const [nowClock, setNowClock] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNowClock(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  // Camera & Cursor Telemetry (auto-fit globe cleanly on Android portrait viewports)
  const [camera, setCamera] = useState<UnifiedCameraState>(() => {
    const w = typeof window !== 'undefined' ? window.innerWidth : 1280;
    return {
      lat: 13.5,
      lng: 14.5,
      zoom: w < 480 ? 1.45 : w < 768 ? 1.85 : 2.35,
      pitch: GOOGLE_MAPS_API_KEY && w >= 768 ? 18 : 0,
      bearing: 0,
    };
  });
  const cameraRef = useRef<UnifiedCameraState>(camera);
  cameraRef.current = camera;
  const [cursorCoord, setCursorCoord] = useState<{ lat: number; lng: number } | null>(null);
  const [tilesLoading, setTilesLoading] = useState(false);
  const [tileError, setTileError] = useState<string | null>(null);

  // Map Layers state
  const [layers, setLayers] = useState<LayerState>({
    mapEngine: GOOGLE_MAPS_API_KEY ? 'google' : 'open',
    baseStyle: 'satellite',
    is3DGlobe: true,
    showTerrain: true,
    terrainExaggeration: 1.5,
    showBuildings3D: true,
    showBoundaries: true,
    showLabels: true,
    showDayNight: true,
    dayNightHourUtc: null,
    showRadar: false,
    radarOpacity: 0.65,
    showTraffic: false,
    showCustomMarkers: true,
    showLocationHistory: true,
    showSharedUsers: true,
    autoRotate: true,
    lowBandwidth: false,
  });

  // Live RainViewer precipitation radar state
  const [radarFrames, setRadarFrames] = useState<RadarFrame[]>([]);
  const [radarFrameIndex, setRadarFrameIndex] = useState(0);
  const [radarPlaying, setRadarPlaying] = useState(false);
  const [radarLoading, setRadarLoading] = useState(false);

  // Imported GeoJSON / KML / GPX layers
  const [importedGeo, setImportedGeo] = useState<ImportedGeoLayer[]>([]);

  // Custom 3D Flyover Tours (persisted locally under OMNIVEX key with legacy fallback read)
  const [tours, setTours] = useState<CameraTour[]>(() => {
    try {
      const raw =
        localStorage.getItem('omnivex-tours-v1') ?? localStorage.getItem('tracknova-tours-v1');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [activeTourId, setActiveTourId] = useState<string | null>(null);
  const [activeTourStopLabel, setActiveTourStopLabel] = useState<string | null>(null);
  const tourTimerRef = useRef<number | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem('omnivex-tours-v1', JSON.stringify(tours));
    } catch {
      // Ignore storage quota issues
    }
  }, [tours]);

  const [providerStatus, setProviderStatus] = useState<ProviderStatus>({
    mapillaryConfigured: false,
    trafficConfigured: false,
  });

  // Search & Discovery state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const [nearbyPois, setNearbyPois] = useState<SearchResult[]>([]);
  const [nearbyLoading, setNearbyLoading] = useState(false);

  // Selected Place / Building Inspector
  const [selectedPlace, setSelectedPlace] = useState<SearchResult | null>(null);
  const [selectedBuilding, setSelectedBuilding] = useState<BuildingSelection | null>(null);
  const [elevationM, setElevationM] = useState<number | null>(null);
  const [elevationLoading, setElevationLoading] = useState(false);
  const [weather, setWeather] = useState<LocationWeather | null>(null);
  const [weatherLoading, setWeatherLoading] = useState(false);
  const pointReqRef = useRef(0);

  // Street-Level Imagery Viewer
  const [streetOpen, setStreetOpen] = useState(false);
  const [streetLoading, setStreetLoading] = useState(false);
  const [streetData, setStreetData] = useState<StreetImageryResponse | null>(null);
  const [streetTarget, setStreetTarget] = useState<{ label: string; lat: number; lng: number } | null>(null);

  // Navigation / Routing state
  const [travelMode, setTravelMode] = useState<TravelMode>('driving');
  const [origin, setOrigin] = useState<GeoPoint | null>(null);
  const [destination, setDestination] = useState<GeoPoint | null>(null);
  const [waypoints, setWaypoints] = useState<GeoPoint[]>([]);
  const [routes, setRoutes] = useState<ComputedRoute[]>([]);
  const [selectedRouteIndex, setSelectedRouteIndex] = useState(0);
  const [routing, setRouting] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [routeElevProfile, setRouteElevProfile] = useState<ElevationProfileResponse | null>(null);
  const [routeElevLoading, setRouteElevLoading] = useState(false);

  // Measurement Tool
  const [measureActive, setMeasureActive] = useState(false);
  const [measurePoints, setMeasurePoints] = useState<GeoPoint[]>([]);

  // Auth & Cloud SQL User Data
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [customMarkers, setCustomMarkers] = useState<CustomMarker[]>([]);
  const [savedRoutes, setSavedRoutes] = useState<SavedRoute[]>([]);
  const [historyPoints, setHistoryPoints] = useState<LocationHistoryPoint[]>([]);
  const [myShares, setMyShares] = useState<LocationShare[]>([]);
  const [sharedWithMe, setSharedWithMe] = useState<SharedUserPosition[]>([]);

  // Live GPS State
  const [gps, setGps] = useState<LiveGpsState>({
    active: false,
    consentHistory: false,
    lat: null,
    lng: null,
    accuracyM: null,
    altitudeM: null,
    speedMps: null,
    headingDeg: null,
    timestamp: null,
    error: null,
    sessionId: null,
  });

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3800);
  }, []);

  // Load provider capability flags on mount
  useEffect(() => {
    fetchProviderStatus().then(setProviderStatus).catch(() => {});
  }, []);

  // Support opening a revocable shared-location URL (?share=<token>)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get('share');
    if (!token) return;
    fetchSharedByToken(token).then((shared) => {
      if (!shared || shared.lastLat === null || shared.lastLng === null) {
        showToast('Shared location link is inactive, expired, or waiting for GPS.');
        return;
      }
      setSharedWithMe((prev) => [shared, ...prev.filter((u) => u.id !== shared.id)]);
      setTimeout(() => {
        mapControllerRef.current?.flyTo({
          lat: shared.lastLat!,
          lng: shared.lastLng!,
          zoom: 15,
          pitch: 40,
          durationMs: 1800,
        });
      }, 600);
      showToast(`Viewing live shared location: ${shared.shareLabel || shared.displayName || 'Guest'}`);
    });
  }, [showToast]);

  // Support deep-link coordinates & camera view (?lat=...&lng=...&z=...&pitch=...&bearing=...&style=...)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('share')) return;
    const latStr = params.get('lat');
    const lngStr = params.get('lng');
    if (!latStr || !lngStr) return;
    const lat = Number(latStr);
    const lng = Number(lngStr);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return;
    }
    const z = Number(params.get('z') ?? '13');
    const pitch = Number(params.get('pitch') ?? '0');
    const bearing = Number(params.get('bearing') ?? '0');
    const styleParam = params.get('style') as MapBaseStyle | null;
    const validStyles: MapBaseStyle[] = ['satellite', 'hybrid', 'standard', 'terrain', 'dark'];
    if (styleParam && validStyles.includes(styleParam)) {
      setLayers((l) => ({ ...l, baseStyle: styleParam, autoRotate: false }));
    } else {
      setLayers((l) => ({ ...l, autoRotate: false }));
    }
    const targetZoom = Number.isFinite(z) ? Math.max(1.2, Math.min(18.5, z)) : 13;
    const targetPitch = Number.isFinite(pitch) ? Math.max(0, Math.min(75, pitch)) : 0;
    const targetBearing = Number.isFinite(bearing) ? bearing : 0;
    setTimeout(() => {
      mapControllerRef.current?.flyTo({
        lat,
        lng,
        zoom: targetZoom,
        pitch: targetPitch,
        bearing: targetBearing,
        durationMs: 1400,
      });
    }, 550);
  }, []);

  // Load authenticated user's persisted data from Cloud SQL
  const hydrateUserData = useCallback(async () => {
    const expectedUid = auth.currentUser?.uid;
    if (!expectedUid) return;
    try {
      const prof = await fetchMyProfile();
      if (auth.currentUser?.uid !== expectedUid) return;
      setProfile(prof);

      const results = await Promise.allSettled([
        fetchMarkers(),
        fetchSavedRoutes(),
        fetchLocationHistory(),
        fetchMyShares(),
        fetchSharedWithMe(),
      ]);
      if (auth.currentUser?.uid !== expectedUid) return;

      const [markersRes, routesRes, histRes, sharesRes, withMeRes] = results;
      if (markersRes.status === 'fulfilled') setCustomMarkers(markersRes.value);
      if (routesRes.status === 'fulfilled') setSavedRoutes(routesRes.value);
      if (histRes.status === 'fulfilled') setHistoryPoints(histRes.value);
      if (sharesRes.status === 'fulfilled') setMyShares(sharesRes.value);
      if (withMeRes.status === 'fulfilled') setSharedWithMe(withMeRes.value);

      // Load authorized devices & geofences for live globe overlay
      const [devRes, zoneRes] = await Promise.allSettled([
        fetchRegisteredDevices(prof.role === 'admin'),
        fetchGeofenceZones(prof.role === 'admin'),
      ]);
      if (auth.currentUser?.uid !== expectedUid) return;
      if (devRes.status === 'fulfilled') setRegisteredDevices(devRes.value);
      if (zoneRes.status === 'fulfilled') setGeofenceZones(zoneRes.value);

      const failedCount = results.filter((r) => r.status === 'rejected').length;
      if (failedCount > 0) {
        console.warn(`Some workspace sections could not load (${failedCount}/5).`);
      }
    } catch (error) {
      console.error('Failed to load user workspace data:', error);
    }
  }, []);

  const handleWsEvent = useCallback(
    (msg: SocketEventMessage) => {
      if ((msg.type === 'device:position' || msg.type === 'device:updated') && msg.data) {
        const updated = msg.data as import('./types/geo.ts').RegisteredDeviceRecord;
        setRegisteredDevices((prev) => {
          const exists = prev.some((d) => d.id === updated.id);
          return exists ? prev.map((d) => (d.id === updated.id ? updated : d)) : [updated, ...prev];
        });
        setCommandRefreshTick((t) => t + 1);
      } else if (msg.type === 'device:registered' || msg.type === 'device:revoked') {
        setCommandRefreshTick((t) => t + 1);
      } else if (msg.type === 'alert:created' && msg.data) {
        const alert = msg.data as { title?: string; message?: string };
        if (alert.title) {
          showToast(alert.title);
          try {
            if (
              typeof window !== 'undefined' &&
              'Notification' in window &&
              window.Notification.permission === 'granted' &&
              window.localStorage.getItem('omnivex_browser_notifications') === '1'
            ) {
              new window.Notification(alert.title, {
                body: alert.message || 'Open OMNIVEX Alerts to review.',
              });
            }
          } catch {
            // Ignore browser notification restrictions inside preview iframes
          }
        }
        setCommandRefreshTick((t) => t + 1);
      } else if (msg.type === 'geofence:event' || msg.type === 'alert:acknowledged') {
        setCommandRefreshTick((t) => t + 1);
      }
    },
    [showToast],
  );

  const wsStatus = useOmnivexSocket(authUser, handleWsEvent);

  const availableDeviceGroups = useMemo(() => {
    const set = new Set<string>();
    for (const d of registeredDevices) {
      if (d.status === 'active' && d.groupName) set.add(d.groupName);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [registeredDevices]);

  const globeSharedUsers = useMemo<SharedUserPosition[]>(() => {
    const devicePositions: SharedUserPosition[] = registeredDevices
      .filter(
        (d) =>
          d.status === 'active' &&
          d.consentGranted &&
          (mapGroupFilter === 'all' || d.groupName === mapGroupFilter) &&
          d.lastLat !== null &&
          d.lastLng !== null,
      )
      .map((d) => ({
        id: 1_000_000 + d.id,
        displayName: d.name,
        shareLabel: `${d.name}${d.groupName ? ` · ${d.groupName}` : ''} (${d.signalState})`,
        sharingEnabled: true,
        signalState: d.signalState,
        lastLat: d.lastLat,
        lastLng: d.lastLng,
        lastAccuracyM: d.lastAccuracyM,
        lastHeading: d.lastHeadingDeg,
        lastSpeedMps: d.lastSpeedMps,
        lastUpdatedAt: d.lastReportedAt,
      }));
    return [...sharedWithMe, ...devicePositions];
  }, [sharedWithMe, registeredDevices, mapGroupFilter]);

  const combinedImportedGeo = useMemo<ImportedGeoLayer[]>(() => {
    const extraLayers: ImportedGeoLayer[] = [];

    const activeZones = geofenceZones.filter((z) => z.isActive);
    if (activeZones.length > 0) {
      const features = activeZones
        .map((z) => {
          if (z.zoneType === 'polygon' && z.geometryJson) {
            try {
              const geom = JSON.parse(z.geometryJson) as GeoJsonPolygon;
              if (geom.type === 'Polygon' && Array.isArray(geom.coordinates)) {
                return {
                  type: 'Feature' as const,
                  properties: { name: z.name, kind: 'geofence', color: z.color },
                  geometry: geom,
                };
              }
            } catch {
              return null;
            }
          }
          const radiusM = Math.max(25, z.radiusM ?? 500);
          const steps = 36;
          const latRad = (z.centerLat * Math.PI) / 180;
          const ring: number[][] = [];
          for (let i = 0; i <= steps; i++) {
            const theta = (i / steps) * Math.PI * 2;
            const dLat = (radiusM * Math.sin(theta)) / 111_320;
            const dLng = (radiusM * Math.cos(theta)) / (111_320 * Math.max(Math.cos(latRad), 0.15));
            ring.push([z.centerLng + dLng, z.centerLat + dLat]);
          }
          return {
            type: 'Feature' as const,
            properties: { name: z.name, kind: 'geofence', color: z.color },
            geometry: { type: 'Polygon' as const, coordinates: [ring] },
          };
        })
        .filter((f): f is NonNullable<typeof f> => f !== null);

      if (features.length > 0) {
        extraLayers.push({
          id: 'omnivex-geofences',
          name: 'Monitoring Zones',
          format: 'geojson',
          data: { type: 'FeatureCollection', features },
          bounds: null,
        });
      }
    }

    if (drawingZone && zoneDraftPoints.length > 0) {
      const draftFeatures: GeoJsonFeature[] = zoneDraftPoints.map((pt, idx) => ({
        type: 'Feature',
        properties: { name: `Vertex ${idx + 1}`, kind: 'zone-draft', color: '#60a5fa' },
        geometry: { type: 'Point', coordinates: [pt.lng, pt.lat] },
      }));
      const coords = zoneDraftPoints.map((p) => [p.lng, p.lat]);
      if (zoneDraftPoints.length === 2) {
        draftFeatures.push({
          type: 'Feature',
          properties: { name: 'Draft Zone Edge', kind: 'zone-draft', color: '#60a5fa' },
          geometry: { type: 'LineString', coordinates: coords },
        });
      } else if (zoneDraftPoints.length >= 3) {
        draftFeatures.push({
          type: 'Feature',
          properties: { name: 'Draft Monitoring Zone', kind: 'zone-draft', color: '#60a5fa' },
          geometry: { type: 'Polygon', coordinates: [[...coords, coords[0]]] },
        });
      }
      extraLayers.push({
        id: 'omnivex-zone-draft',
        name: 'Draft Geofence',
        format: 'geojson',
        data: { type: 'FeatureCollection', features: draftFeatures },
        bounds: null,
      });
    }

    if (plottedDeviceTrail && plottedDeviceTrail.points.length > 0) {
      const trip = analyzeDeviceTrail(plottedDeviceTrail.points);
      const ordered = trip.ordered;
      const safeIdx = Math.min(Math.max(0, trailPlaybackIdx), ordered.length - 1);
      const trailFeatures: GeoJsonFeature[] = [];

      // Full track (muted base line)
      if (ordered.length >= 2) {
        trailFeatures.push({
          type: 'Feature',
          properties: {
            name: `${plottedDeviceTrail.deviceName} Full Track`,
            kind: 'device-trail-base',
            color: '#64748b',
            width: 2.5,
          },
          geometry: {
            type: 'LineString',
            coordinates: ordered.map((p) => [p.lng, p.lat]),
          },
        });
      }

      // Played segment up to scrubber index
      if (safeIdx >= 1) {
        trailFeatures.push({
          type: 'Feature',
          properties: {
            name: `${plottedDeviceTrail.deviceName} Track`,
            kind: 'device-trail-line',
            color: '#38bdf8',
            width: 4.5,
          },
          geometry: {
            type: 'LineString',
            coordinates: ordered.slice(0, safeIdx + 1).map((p) => [p.lng, p.lat]),
          },
        });
      }

      // Detected stop markers
      trip.stops.forEach((stop, i) => {
        trailFeatures.push({
          type: 'Feature',
          properties: {
            name: `Stop #${i + 1} · ${formatDurationShort(stop.durationSec)}`,
            kind: 'device-trail-stop',
            color: '#f59e0b',
            radius: 6.5,
          },
          geometry: { type: 'Point', coordinates: [stop.lng, stop.lat] },
        });
      });

      // Start point
      trailFeatures.push({
        type: 'Feature',
        properties: {
          name: `${plottedDeviceTrail.deviceName} Start`,
          kind: 'device-trail-start',
          color: '#60a5fa',
          radius: 5.5,
        },
        geometry: { type: 'Point', coordinates: [ordered[0].lng, ordered[0].lat] },
      });

      // Active playback cursor
      const cursor = ordered[safeIdx];
      trailFeatures.push({
        type: 'Feature',
        properties: {
          name: `${plottedDeviceTrail.deviceName} @ ${new Date(cursor.recordedAt).toLocaleTimeString()}`,
          kind: 'device-trail-cursor',
          color: '#10b981',
          radius: 9.5,
        },
        geometry: { type: 'Point', coordinates: [cursor.lng, cursor.lat] },
      });

      extraLayers.push({
        id: 'omnivex-device-trail',
        name: `${plottedDeviceTrail.deviceName} History`,
        format: 'geojson',
        data: { type: 'FeatureCollection', features: trailFeatures },
        bounds: null,
      });
    }

    return extraLayers.length === 0 ? importedGeo : [...importedGeo, ...extraLayers];
  }, [importedGeo, geofenceZones, drawingZone, zoneDraftPoints, plottedDeviceTrail, trailPlaybackIdx]);

  const plottedTripSummary = useMemo(
    () => (plottedDeviceTrail ? analyzeDeviceTrail(plottedDeviceTrail.points) : null),
    [plottedDeviceTrail],
  );

  useEffect(() => {
    if (!trailPlaying || !plottedTripSummary || plottedTripSummary.ordered.length < 2) {
      return;
    }
    const maxIdx = plottedTripSummary.ordered.length - 1;
    const intervalMs = Math.max(80, Math.round(700 / trailSpeed));
    const timer = window.setInterval(() => {
      setTrailPlaybackIdx((prev) => {
        if (prev >= maxIdx) {
          setTrailPlaying(false);
          return maxIdx;
        }
        return prev + 1;
      });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [trailPlaying, trailSpeed, plottedTripSummary]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      if (user) {
        hydrateUserData();
      } else {
        setProfile(null);
        setCustomMarkers([]);
        setSavedRoutes([]);
        setHistoryPoints([]);
        setMyShares([]);
        setSharedWithMe([]);
        setRegisteredDevices([]);
        setGeofenceZones([]);
        setGps((g) => ({ ...g, consentHistory: false }));
      }
    });
    return () => unsub();
  }, [hydrateUserData]);

  // Debounced global search
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      if (!activeCategory) setSearchResults([]);
      setSearchError(null);
      return;
    }
    setActiveCategory(null);
    const timer = setTimeout(async () => {
      setSearching(true);
      setSearchError(null);
      try {
        const res = await searchLocations(q, camera.lat, camera.lng);
        setSearchResults(res);
      } catch {
        setSearchError('Geocoding search is temporarily unreachable.');
      } finally {
        setSearching(false);
      }
    }, 320);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Listen to fullscreen changes
  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Keyboard shortcuts for effortless zoom (+/-/0) and closing overlays (Escape)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape') {
        if (showSolarView) setShowSolarView(false);
        else if (streetOpen) setStreetOpen(false);
        else if (showAttribution) setShowAttribution(false);
        else if (measureActive) {
          setMeasureActive(false);
          setMeasurePoints([]);
        }
        return;
      }
      if (streetOpen || showSolarView) return;
      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        mapControllerRef.current?.zoomIn(220);
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        mapControllerRef.current?.zoomOut(220);
      } else if (e.key === '0') {
        e.preventDefault();
        setIsOrbiting(false);
        setLayers((l) => ({ ...l, is3DGlobe: true, autoRotate: true }));
        mapControllerRef.current?.flyTo({
          lat: 13.5,
          lng: 14.5,
          zoom: 2.35,
          pitch: 0,
          bearing: 0,
          durationMs: 1400,
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showSolarView, streetOpen, showAttribution, measureActive]);

  // Flush consented GPS history points every 15s
  useEffect(() => {
    if (!gps.active || !gps.consentHistory || !authUser) return;
    const id = setInterval(async () => {
      if (historyBufferRef.current.length === 0) return;
      const batch = [...historyBufferRef.current];
      historyBufferRef.current = [];
      try {
        await pushHistoryPoints(batch);
        const refreshed = await fetchLocationHistory();
        setHistoryPoints(refreshed);
      } catch {
        historyBufferRef.current.unshift(...batch);
      }
    }, 15_000);
    return () => clearInterval(id);
  }, [gps.active, gps.consentHistory, authUser]);

  // Helper: fetch elevation + live weather for selected point
  const loadElevation = useCallback(async (lat: number, lng: number) => {
    const reqId = ++pointReqRef.current;
    setElevationLoading(true);
    setWeatherLoading(true);
    setElevationM(null);
    setWeather(null);
    const [elevVal, wxVal] = await Promise.all([
      fetchElevation(lat, lng),
      fetchWeather(lat, lng),
    ]);
    if (pointReqRef.current !== reqId) return;
    setElevationM(elevVal);
    setElevationLoading(false);
    setWeather(wxVal);
    setWeatherLoading(false);
  }, []);

  // Copy shareable deep link for the currently inspected location
  const handleCopyShareLink = useCallback(() => {
    if (!selectedPlace) return;
    const url = new URL(window.location.href);
    url.search = '';
    url.searchParams.set('lat', selectedPlace.lat.toFixed(5));
    url.searchParams.set('lng', selectedPlace.lng.toFixed(5));
    url.searchParams.set('z', Math.max(camera.zoom, 12).toFixed(1));
    if (camera.pitch > 1) url.searchParams.set('pitch', String(Math.round(camera.pitch)));
    if (Math.abs(camera.bearing) > 1) url.searchParams.set('bearing', String(Math.round(camera.bearing)));
    url.searchParams.set('style', layers.baseStyle);
    navigator.clipboard?.writeText(url.toString())
      .then(() => showToast('Shareable location link copied to clipboard.'))
      .catch(() => showToast('Could not copy link automatically.'));
  }, [selectedPlace, camera.zoom, camera.pitch, camera.bearing, layers.baseStyle, showToast]);

  // Smooth camera flight helper
  const flyToPlace = useCallback((place: SearchResult, zoomOverride?: number) => {
    const controller = mapControllerRef.current;
    if (!controller) return;
    setIsOrbiting(false);
    if (place.boundingBox && !zoomOverride) {
      const [w, s, e, n] = place.boundingBox;
      if (Number.isFinite(w) && Number.isFinite(s) && Number.isFinite(e) && Number.isFinite(n)) {
        controller.fitBounds({ west: w, south: s, east: e, north: n, paddingPx: 72, maxZoom: 16.5, durationMs: 1500 });
        return;
      }
    }
    const targetZoom =
      zoomOverride ??
      (place.category === 'coordinates'
        ? 14.5
        : place.type === 'country'
          ? 5.5
          : place.type === 'city'
            ? 11.8
            : 15.6);
    controller.flyTo({
      lat: place.lat,
      lng: place.lng,
      zoom: targetZoom,
      pitch: targetZoom >= 14 ? 58 : targetZoom >= 10 ? 32 : 0,
      durationMs: 1600,
    });
  }, []);

  const handleSelectSearchResult = useCallback(
    (item: SearchResult) => {
      setSelectedPlace(item);
      setSelectedBuilding(null);
      flyToPlace(item);
      loadElevation(item.lat, item.lng);
      if (window.innerWidth < 768) setSidebarOpen(false);
    },
    [flyToPlace, loadElevation],
  );

  const handlePresetClick = useCallback((preset: PresetPlace) => {
    const controller = mapControllerRef.current;
    if (!controller) return;
    setIsOrbiting(false);
    if (preset.globe) {
      setLayers((l) => ({ ...l, is3DGlobe: true, autoRotate: true }));
    }
    controller.flyTo({
      lat: preset.lat,
      lng: preset.lng,
      zoom: preset.zoom,
      pitch: preset.pitch,
      bearing: preset.bearing,
      durationMs: 2000,
    });
    if (window.innerWidth < 768) setSidebarOpen(false);
  }, []);

  const handleCategoryClick = useCallback(async (category: string) => {
    const controller = mapControllerRef.current;
    if (!controller) return;
    if (activeCategory === category) {
      setActiveCategory(null);
      setNearbyPois([]);
      return;
    }
    if (controller.getZoom() < 7) {
      showToast('Zoom in closer to a city or region to discover nearby places.');
      return;
    }
    const b = controller.getBounds();
    if (!b) return;
    setActiveCategory(category);
    setNearbyLoading(true);
    setSearchError(null);
    try {
      const items = await fetchNearbyPois(category, b);
      setNearbyPois(items);
      setSearchResults(items);
      if (items.length === 0) {
        showToast(`No ${category} found in the current view.`);
      }
    } catch {
      setSearchError('Unable to load nearby places right now.');
    } finally {
      setNearbyLoading(false);
    }
  }, [activeCategory, showToast]);

  const handleMapClick = useCallback(
    async (lat: number, lng: number, building?: BuildingSelection | null) => {
      if (drawingZone) {
        setZoneDraftPoints((pts) => [...pts, { lat, lng }]);
        return;
      }

      if (measureActive) {
        setMeasurePoints((pts) => [...pts, { lat, lng }]);
        return;
      }

      const placeholder: SearchResult = {
        id: `pin-${lat.toFixed(5)}-${lng.toFixed(5)}`,
        name: building?.name || 'Inspecting location…',
        displayName: formatCoordDecimal(lat, lng),
        category: building ? 'building' : 'pin',
        type: building?.buildingType || 'point',
        lat,
        lng,
        source: 'coordinates',
      };
      setSelectedPlace(placeholder);
      setSelectedBuilding(building ?? null);
      loadElevation(lat, lng);

      const rev = await reverseGeocode(lat, lng);
      if (rev) {
        setSelectedPlace((cur) =>
          cur && cur.id === placeholder.id
            ? {
                ...cur,
                name: building?.name || rev.name,
                displayName: rev.displayName,
                country: rev.country,
                city: rev.city,
                category: building ? 'building' : rev.category,
                type: building?.buildingType || rev.type,
              }
            : cur,
        );
      }
    },
    [drawingZone, measureActive, loadElevation],
  );

  // Open honest street-level imagery viewer (5 km default for stronger global coverage)
  const openStreetLevel = useCallback(async (label: string, lat: number, lng: number, radius = 5000) => {
    setStreetTarget({ label, lat, lng });
    setStreetOpen(true);
    setStreetLoading(true);
    const data = await fetchStreetImagery(lat, lng, radius);
    setStreetData(data);
    setStreetLoading(false);
  }, []);

  const handleFocusStreetItem = useCallback((item: StreetImageryItem) => {
    mapControllerRef.current?.easeTo({
      lat: item.lat,
      lng: item.lng,
      durationMs: 500,
    });
  }, []);

  // Fetch RainViewer radar frames when Live Weather Radar is enabled
  useEffect(() => {
    if (!layers.showRadar) {
      setRadarPlaying(false);
      return;
    }
    let cancelled = false;
    setRadarLoading(true);
    fetchRadarFrames().then((res) => {
      if (cancelled) return;
      setRadarFrames(res.frames);
      setRadarFrameIndex(Math.max(0, res.frames.length - 1));
      setRadarLoading(false);
      if (!res.available) {
        showToast('Live radar feed is temporarily unavailable.');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [layers.showRadar, showToast]);

  // Animate radar timeline frames
  useEffect(() => {
    if (!radarPlaying || !layers.showRadar || radarFrames.length < 2) return;
    const id = window.setInterval(() => {
      setRadarFrameIndex((prev) => (prev + 1) % radarFrames.length);
    }, 650);
    return () => window.clearInterval(id);
  }, [radarPlaying, layers.showRadar, radarFrames.length]);

  const activeRadarTileUrl =
    layers.showRadar && radarFrames[radarFrameIndex] ? radarFrames[radarFrameIndex].tileUrl : null;

  // Fetch route elevation profile whenever active route changes
  useEffect(() => {
    const active = routes[selectedRouteIndex];
    if (!active || active.geometry.coordinates.length < 2) {
      setRouteElevProfile(null);
      return;
    }
    let cancelled = false;
    setRouteElevLoading(true);
    fetchElevationProfile(active.geometry.coordinates).then((res) => {
      if (cancelled) return;
      setRouteElevProfile(res);
      setRouteElevLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [routes, selectedRouteIndex]);

  // Stop & Play Custom 3D Flyover Tours
  const stopTour = useCallback(() => {
    if (tourTimerRef.current !== null) {
      window.clearTimeout(tourTimerRef.current);
      tourTimerRef.current = null;
    }
    setActiveTourId(null);
    setActiveTourStopLabel(null);
  }, []);

  const playTour = useCallback(
    (tour: CameraTour) => {
      stopTour();
      if (!tour.stops.length) return;
      setIsOrbiting(false);
      setLayers((l) => ({ ...l, autoRotate: false }));
      setActiveTourId(tour.id);

      let idx = 0;
      const runNext = () => {
        if (idx >= tour.stops.length) {
          stopTour();
          return;
        }
        const stop = tour.stops[idx];
        setActiveTourStopLabel(`${tour.name} · ${stop.label} (${idx + 1}/${tour.stops.length})`);
        mapControllerRef.current?.flyTo({
          lat: stop.lat,
          lng: stop.lng,
          zoom: stop.zoom,
          pitch: stop.pitch,
          bearing: stop.bearing,
          durationMs: Math.min(2600, Math.max(1100, stop.durationSec * 450)),
        });
        idx += 1;
        tourTimerRef.current = window.setTimeout(runNext, stop.durationSec * 1000);
      };
      runNext();
    },
    [stopTour],
  );

  useEffect(() => stopTour, [stopTour]);

  // Live ISS orbital position polling (pauses when tab is hidden)
  useEffect(() => {
    if (!showIssOnMap && !spaceTrackOpen && !followIss) return;
    let cancelled = false;
    const loadIss = async () => {
      if (document.hidden) return;
      const pos = await fetchIssPosition();
      if (!cancelled && pos) {
        setIssPosition(pos);
        if (followIss) {
          mapControllerRef.current?.easeTo({
            lat: pos.lat,
            lng: pos.lng,
            durationMs: 1400,
          });
        }
      }
    };
    loadIss();
    const intervalMs = spaceTrackOpen || followIss ? 6000 : 12000;
    const id = window.setInterval(loadIss, intervalMs);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [showIssOnMap, spaceTrackOpen, followIss]);

  // Poll paired mobile device beacon (every 3 seconds while active)
  useEffect(() => {
    if (!beaconSession) {
      setBeaconState(null);
      return;
    }
    let cancelled = false;
    const poll = async () => {
      const st = await pollDeviceBeacon(beaconSession.id, beaconSession.readKey);
      if (cancelled) return;
      if (!st) {
        setBeaconSession(null);
        setBeaconState(null);
        showToast('Mobile beacon disconnected or expired.');
        return;
      }
      setBeaconState(st);
      if (followBeacon && st.latest) {
        mapControllerRef.current?.easeTo({
          lat: st.latest.lat,
          lng: st.latest.lng,
          durationMs: 1000,
        });
      }
    };
    poll();
    const id = window.setInterval(poll, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [beaconSession, followBeacon, showToast]);

  // Routing handlers
  const runRouting = useCallback(
    async (
      modeOverride?: TravelMode,
      origOverride?: GeoPoint,
      destOverride?: GeoPoint,
      wpOverride?: GeoPoint[],
    ) => {
      const m = modeOverride ?? travelMode;
      const o = origOverride ?? origin;
      const d = destOverride ?? destination;
      const wps = wpOverride ?? waypoints;
      if (!o || !d) return;
      setRouting(true);
      setRouteError(null);
      try {
        const res = await computeRoutes(m, o, d, wps);
        if (res.routes.length === 0) {
          setRoutes([]);
          setRouteError(res.error || 'No route found between these locations.');
          return;
        }
        setRoutes(res.routes);
        setSelectedRouteIndex(0);

        // Fit map cleanly around route bounds
        const coords = res.routes[0].geometry.coordinates;
        if (coords.length >= 2 && mapControllerRef.current) {
          let minLng = coords[0][0];
          let maxLng = coords[0][0];
          let minLat = coords[0][1];
          let maxLat = coords[0][1];
          for (const [lng, lat] of coords) {
            if (lng < minLng) minLng = lng;
            if (lng > maxLng) maxLng = lng;
            if (lat < minLat) minLat = lat;
            if (lat > maxLat) maxLat = lat;
          }
          mapControllerRef.current.fitBounds({
            west: minLng,
            south: minLat,
            east: maxLng,
            north: maxLat,
            paddingPx: 88,
            durationMs: 1200,
          });
        }
      } catch {
        setRouteError('Routing service unavailable. Please retry.');
      } finally {
        setRouting(false);
      }
    },
    [travelMode, origin, destination],
  );

  // Helper: apply an exact browser GPS position fix
  const applyGpsFix = useCallback(
    (pos: GeolocationPosition, sessionId: string, shouldFly: boolean) => {
      const { latitude, longitude, accuracy, altitude, speed, heading } = pos.coords;
      setGps((prev) => {
        if (prev.consentHistory && auth.currentUser) {
          historyBufferRef.current.push({
            sessionId: prev.sessionId || sessionId,
            lat: latitude,
            lng: longitude,
            accuracyM: accuracy ?? null,
            altitudeM: altitude ?? null,
            speedMps: speed ?? null,
            headingDeg: heading ?? null,
          });
        }
        return {
          ...prev,
          active: true,
          locating: false,
          source: 'gps',
          approxLabel: null,
          lat: latitude,
          lng: longitude,
          accuracyM: accuracy ?? null,
          altitudeM: altitude ?? null,
          speedMps: speed ?? null,
          headingDeg: heading ?? null,
          timestamp: pos.timestamp,
          error: null,
        };
      });

      if (shouldFly && mapControllerRef.current) {
        setIsOrbiting(false);
        setLayers((l) => ({ ...l, autoRotate: false }));
        mapControllerRef.current.flyTo({
          lat: latitude,
          lng: longitude,
          zoom: Math.max(mapControllerRef.current.getZoom(), 15.5),
          pitch: 0,
          durationMs: 1400,
        });
      }

      if (auth.currentUser) {
        pushLiveLocation({
          lat: latitude,
          lng: longitude,
          accuracyM: accuracy ?? null,
          heading: heading ?? null,
          speedMps: speed ?? null,
        }).catch(() => {});
      }
    },
    [],
  );

  // Live GPS Start / Stop (high-accuracy -> automatic low-accuracy Wi-Fi fallback -> clear retry)
  const startGpsTracking = useCallback(() => {
    if (watchIdRef.current !== null) {
      navigator.geolocation?.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (!navigator.geolocation) {
      setGps((g) => ({
        ...g,
        active: false,
        locating: false,
        error: 'Geolocation is not supported in this browser. Try "Use Approximate Location" or search your city.',
      }));
      return;
    }
    const sessionId = `sess-${Date.now()}`;
    setGps((g) => ({ ...g, error: null, locating: true, sessionId }));
    showToast('Finding your location…');

    const handleGpsFail = (err: GeolocationPositionError) => {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      const inIframe = window.self !== window.top;
      setGps((g) => ({
        ...g,
        active: false,
        locating: false,
        error:
          err.code === err.PERMISSION_DENIED
            ? inIframe
              ? 'Location permission is blocked in this preview frame. Open the app in its own tab and allow Location, or use Approximate Location below.'
              : 'Location permission denied. Allow Location access in your browser address bar, or use Approximate Location below.'
            : 'Could not get a device GPS fix (try Wi-Fi/outdoor signal, or click "Use Approximate Location" below).',
      }));
    };

    const beginWatch = (useHighAccuracy: boolean) => {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      watchIdRef.current = navigator.geolocation.watchPosition(
        (pos) => applyGpsFix(pos, sessionId, false),
        (err) => {
          // Only surface fatal denial during watch; transient timeouts keep last known fix
          if (err.code === err.PERMISSION_DENIED) {
            handleGpsFail(err);
          }
        },
        { enableHighAccuracy: useHighAccuracy, maximumAge: 10000, timeout: 20000 },
      );
    };

    // 1) Try high-accuracy device GPS first
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        applyGpsFix(pos, sessionId, true);
        beginWatch(true);
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          handleGpsFail(err);
          return;
        }
        // 2) Automatic fallback to Wi-Fi / network location for desktops & indoor browsers
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            applyGpsFix(pos, sessionId, true);
            beginWatch(false);
          },
          (fallbackErr) => handleGpsFail(fallbackErr),
          { enableHighAccuracy: false, maximumAge: 60000, timeout: 10000 },
        );
      },
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 7000 },
    );
  }, [applyGpsFix, showToast]);

  // Real approximate location via user's own browser network IP (explicitly labeled as approximate)
  const locateByIpFallback = useCallback(async () => {
    setGps((g) => ({ ...g, locating: true, error: null }));
    try {
      let lat: number | null = null;
      let lng: number | null = null;
      let label = 'Approximate area';
      let accuracyM = 10000;

      const geoResp = await fetch('https://get.geojs.io/v1/ip/geo.json', {
        signal: AbortSignal.timeout(6000),
      });
      if (geoResp.ok) {
        const d = (await geoResp.json()) as {
          latitude?: string | number;
          longitude?: string | number;
          city?: string;
          region?: string;
          country?: string;
          accuracy?: number;
        };
        lat = Number(d.latitude);
        lng = Number(d.longitude);
        const parts = [d.city, d.region, d.country].filter(Boolean);
        if (parts.length > 0) label = parts.join(', ');
        if (typeof d.accuracy === 'number' && Number.isFinite(d.accuracy)) {
          accuracyM = Math.max(2000, d.accuracy * 1000);
        }
      }

      if (lat === null || lng === null || !Number.isFinite(lat) || !Number.isFinite(lng)) {
        const whoResp = await fetch('https://ipwho.is/', { signal: AbortSignal.timeout(6000) });
        if (whoResp.ok) {
          const w = (await whoResp.json()) as {
            success?: boolean;
            latitude?: number;
            longitude?: number;
            city?: string;
            region?: string;
            country?: string;
          };
          if (w.success && typeof w.latitude === 'number' && typeof w.longitude === 'number') {
            lat = w.latitude;
            lng = w.longitude;
            const parts = [w.city, w.region, w.country].filter(Boolean);
            if (parts.length > 0) label = parts.join(', ');
          }
        }
      }

      if (lat === null || lng === null || !Number.isFinite(lat) || !Number.isFinite(lng)) {
        throw new Error('IP lookup returned invalid coordinates');
      }

      setLayers((l) => ({ ...l, autoRotate: false }));
      setGps((g) => ({
        ...g,
        active: false,
        locating: false,
        source: 'ip',
        approxLabel: label,
        lat,
        lng,
        accuracyM,
        speedMps: null,
        altitudeM: null,
        headingDeg: null,
        timestamp: Date.now(),
        error: null,
      }));
      setIsOrbiting(false);
      mapControllerRef.current?.flyTo({
        lat,
        lng,
        zoom: 11.5,
        pitch: 0,
        durationMs: 1400,
      });
      showToast(`Approximate location found: ${label} (network IP)`);
    } catch {
      setGps((g) => ({
        ...g,
        locating: false,
        error: 'Unable to determine approximate network location. Please search your city directly.',
      }));
    }
  }, [showToast]);

  const stopGpsTracking = useCallback(() => {
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setGps((g) => ({ ...g, active: false, locating: false }));
  }, []);

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  const handleMyLocationButton = useCallback(() => {
    if (gps.lat !== null && gps.lng !== null && gps.source === 'gps') {
      setIsOrbiting(false);
      setLayers((l) => ({ ...l, autoRotate: false }));
      mapControllerRef.current?.flyTo({
        lat: gps.lat,
        lng: gps.lng,
        zoom: 15.5,
        pitch: 0,
        durationMs: 1200,
      });
      return;
    }
    startGpsTracking();
    setActiveTab('profile');
    setSidebarOpen(true);
  }, [gps.lat, gps.lng, gps.source, startGpsTracking]);

  // Measure calculations
  const measureTotalM = totalPathDistanceM(measurePoints);
  const measureAreaSqM = polygonAreaSqM(measurePoints);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  };

  const handleSignIn = async () => {
    try {
      await signInWithGoogle();
    } catch {
      showToast('Sign-in was cancelled or blocked.');
    }
  };

  const handleSecureSignOut = async () => {
    await secureServerLogout();
    await logOut();
    showToast('Signed out securely across all sessions.');
  };

  const useGoogleEngine =
    Boolean(GOOGLE_MAPS_API_KEY) && layers.mapEngine === 'google' && layers.baseStyle !== 'dark';

  const handleToggleOrbit = useCallback(() => {
    const controller = mapControllerRef.current;
    if (!controller?.flyAround) {
      showToast('Aerial orbit animation is available in Google 3D view.');
      return;
    }
    if (isOrbiting) {
      controller.stopAnimation?.();
      setIsOrbiting(false);
      return;
    }
    setIsOrbiting(true);
    controller.flyAround({
      lat: selectedPlace ? selectedPlace.lat : cameraRef.current.lat,
      lng: selectedPlace ? selectedPlace.lng : cameraRef.current.lng,
      tiltDeg: Math.max(45, Math.min(72, cameraRef.current.pitch || 60)),
      headingDeg: cameraRef.current.bearing,
      durationMs: 28_000,
      repeatCount: 1,
    });
  }, [isOrbiting, selectedPlace, showToast]);

  return (
    <div className="relative h-[100dvh] w-full overflow-hidden bg-[#05030b] text-slate-100">
      {/* Runtime Quota Banner for Google Maps Platform */}
      {gmpQuotaExceeded && (
        <div className="sticky top-0 z-50 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-center text-xs text-amber-900 shadow-sm md:text-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-amber-950 underline hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {/* Full-Viewport Interactive 3D Earth & Satellite Map Engine */}
      {useGoogleEngine ? (
        <GoogleEarthViewport
          apiKey={GOOGLE_MAPS_API_KEY}
          layers={layers}
          initialCamera={cameraRef.current}
          routes={routes}
          selectedRouteIndex={selectedRouteIndex}
          origin={origin}
          destination={destination}
          waypoints={waypoints}
          importedGeo={combinedImportedGeo}
          radarTileUrl={activeRadarTileUrl}
          radarOpacity={layers.radarOpacity}
          selectedPlace={selectedPlace}
          nearbyPois={nearbyPois}
          customMarkers={customMarkers}
          historyPoints={historyPoints}
          sharedUsers={globeSharedUsers}
          issPosition={showIssOnMap ? issPosition : null}
          trackedBeacon={beaconState}
          liveGps={gps}
          measureActive={measureActive || drawingZone}
          measurePoints={drawingZone ? [] : measurePoints}
          onMapClick={handleMapClick}
          onCursorMove={(lat, lng) => setCursorCoord({ lat, lng })}
          onCameraChange={setCamera}
          onSelectRoute={setSelectedRouteIndex}
          onSelectPoi={(poi) => handleSelectSearchResult(poi)}
          onSelectCustomMarker={(m) => {
            handleSelectSearchResult({
              id: `marker-${m.id}`,
              name: m.title,
              displayName: m.description || 'Saved custom marker',
              category: m.category,
              type: 'Saved Pin',
              lat: m.lat,
              lng: m.lng,
              source: 'coordinates',
            });
          }}
          onTileStatus={(loading, error) => {
            setTilesLoading(loading);
            if (error) setTileError(error);
            else if (!loading) setTileError(null);
          }}
          onControllerReady={(controller) => {
            mapControllerRef.current = controller;
          }}
          on3DUnavailable={(reason) => {
            showToast(reason);
            setIsOrbiting(false);
          }}
          onAuthOrQuotaError={() => setGmpQuotaExceeded(true)}
        />
      ) : (
        <EarthViewport
          layers={layers}
          trafficTileUrl={providerStatus.trafficConfigured ? TRAFFIC_PROXY_TILE_URL : undefined}
          radarTileUrl={activeRadarTileUrl}
          routes={routes}
          selectedRouteIndex={selectedRouteIndex}
          origin={origin}
          destination={destination}
          waypoints={waypoints}
          importedGeo={combinedImportedGeo}
          selectedPlace={selectedPlace}
          nearbyPois={nearbyPois}
          customMarkers={customMarkers}
          historyPoints={historyPoints}
          sharedUsers={globeSharedUsers}
          issPosition={showIssOnMap ? issPosition : null}
          trackedBeacon={beaconState}
          liveGps={gps}
          measureActive={measureActive || drawingZone}
          measurePoints={drawingZone ? [] : measurePoints}
          onMapClick={handleMapClick}
          onCursorMove={(lat, lng) => setCursorCoord({ lat, lng })}
          onCameraChange={setCamera}
          onSelectRoute={setSelectedRouteIndex}
          onSelectPoi={(poi) => handleSelectSearchResult(poi)}
          onSelectCustomMarker={(m) => {
            handleSelectSearchResult({
              id: `marker-${m.id}`,
              name: m.title,
              displayName: m.description || 'Saved custom marker',
              category: m.category,
              type: 'Saved Pin',
              lat: m.lat,
              lng: m.lng,
              source: 'coordinates',
            });
          }}
          onTileStatus={(loading, error) => {
            setTilesLoading(loading);
            if (error) setTileError(error);
            else if (!loading) setTileError(null);
          }}
          onMapReady={(map) => {
            mapControllerRef.current = createMapLibreController(map);
          }}
        />
      )}

      {/* Subtle Orbital Viewport Vignette (space view only) & Faint Center Crosshair */}
      {camera.zoom <= 4.5 && !streetOpen && !showSolarView && (
        <div className="tn-orbital-frame fixed inset-0 z-10" />
      )}
      {!streetOpen && !showSolarView && !measureActive && !drawingZone && !sidebarOpen && camera.zoom <= 5.5 && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed left-1/2 top-1/2 z-10 h-14 w-14 -translate-x-1/2 -translate-y-1/2 opacity-30"
        >
          <span className="absolute left-1/2 top-0 h-3 w-px -translate-x-1/2 bg-blue-300" />
          <span className="absolute bottom-0 left-1/2 h-3 w-px -translate-x-1/2 bg-blue-300" />
          <span className="absolute left-0 top-1/2 h-px w-3 -translate-y-1/2 bg-blue-300" />
          <span className="absolute right-0 top-1/2 h-px w-3 -translate-y-1/2 bg-blue-300" />
        </div>
      )}

      {/* Compact Single-Row Top Header (Safe-Area Aware, Clean at 360px) */}
      <header className="pointer-events-none fixed left-0 right-0 top-0 z-30 flex items-center gap-1.5 px-2.5 pt-[max(0.625rem,env(safe-area-inset-top))] sm:gap-2 sm:px-3 md:left-4 md:right-auto md:w-[376px] md:px-0 md:pt-4">
        <button
          type="button"
          onClick={() => {
            setSelectedPlace(null);
            setSelectedBuilding(null);
            setActiveTab('search');
            setSidebarOpen(true);
          }}
          aria-label="Search places and coordinates"
          className="tn-glass-strong pointer-events-auto flex h-11 min-w-0 flex-1 items-center gap-1.5 rounded-2xl px-2.5 text-left transition hover:border-blue-400/60 sm:gap-2 sm:px-3.5"
        >
          <Globe className="h-4 w-4 shrink-0 text-blue-400" />
          <span className="shrink-0 font-[family-name:var(--font-display)] text-[13px] font-bold tracking-[0.12em] text-white whitespace-nowrap sm:text-sm sm:tracking-[0.16em]">
            OMNIVEX
          </span>
          <span className="h-4 w-px shrink-0 bg-blue-300/20" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-xs text-slate-400 sm:hidden">
            Search…
          </span>
          <span className="hidden min-w-0 flex-1 truncate text-xs text-slate-400 sm:inline">
            Search places…
          </span>
          <Search className="h-4 w-4 shrink-0 text-blue-300" />
        </button>

        <button
          type="button"
          onClick={() => {
            setCommandInitialModule('overview');
            setCommandSuiteOpen(true);
            setModuleHash('overview');
          }}
          title="Command Suite (Devices, Geofences, Analytics)"
          aria-label="Open OMNIVEX Command Suite"
          className="tn-glass-strong pointer-events-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-blue-300 transition hover:border-blue-400/70 hover:text-white"
        >
          <LayoutDashboard className="h-5 w-5" />
        </button>

        <button
          type="button"
          onClick={() => {
            if (sidebarOpen && activeTab === 'settings') {
              setSidebarOpen(false);
            } else {
              setSelectedPlace(null);
              setSelectedBuilding(null);
              setActiveTab('settings');
              setSidebarOpen(true);
            }
          }}
          title="Settings & Tools"
          aria-label="Settings and tools"
          className={`tn-glass-strong pointer-events-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl transition ${
            sidebarOpen && activeTab === 'settings'
              ? 'border-blue-400/80 bg-blue-600/25 text-blue-200'
              : 'text-slate-200 hover:border-blue-400/60 hover:text-white'
          }`}
        >
          <Settings className="h-5 w-5" />
        </button>
      </header>

      {/* Responsive Panel: Bottom Sheet on Mobile, Left Drawer on Desktop */}
      {sidebarOpen && (
        <aside
          role="dialog"
          aria-label={
            activeTab === 'search'
              ? 'Search places'
              : activeTab === 'directions'
                ? 'Route directions'
                : activeTab === 'layers'
                  ? 'Map layers'
                  : activeTab === 'places'
                    ? 'Saved places'
                    : activeTab === 'profile'
                      ? 'Profile and GPS'
                      : 'Settings and tools'
          }
          className="tn-glass-strong ovx-sheet-enter fixed bottom-[calc(4rem+env(safe-area-inset-bottom))] left-0 right-0 z-30 flex max-h-[65dvh] flex-col overflow-hidden rounded-t-3xl border-b-0 shadow-2xl md:bottom-auto md:left-4 md:right-auto md:top-[4.75rem] md:max-h-[calc(100dvh-6rem)] md:w-[368px] md:rounded-2xl md:border-b"
        >
          {/* Mobile Grab Handle */}
          <div className="flex justify-center pt-2.5 pb-1 md:hidden" aria-hidden="true">
            <span className="h-1 w-10 rounded-full bg-white/20" />
          </div>

          {/* Sheet Header */}
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-2.5">
            <h2 className="font-[family-name:var(--font-display)] text-sm font-semibold tracking-wide text-white whitespace-nowrap">
              {activeTab === 'search'
                ? 'Search'
                : activeTab === 'directions'
                  ? 'Directions'
                  : activeTab === 'layers'
                    ? 'Layers'
                    : activeTab === 'places'
                      ? 'Saved'
                      : activeTab === 'profile'
                        ? 'Profile'
                        : 'Settings'}
            </h2>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              aria-label="Close panel"
              className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 transition hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Clean Segmented Sub-Switcher inside Search / Directions */}
          {(activeTab === 'search' || activeTab === 'directions') && (
            <div className="border-b border-white/10 px-4 py-2">
              <div className="grid grid-cols-2 gap-1 rounded-xl bg-white/[0.04] p-1">
                <button
                  type="button"
                  onClick={() => setActiveTab('search')}
                  className={`min-h-[36px] rounded-lg text-xs font-semibold transition ${
                    activeTab === 'search'
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Places
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('directions')}
                  className={`min-h-[36px] rounded-lg text-xs font-semibold transition ${
                    activeTab === 'directions'
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Directions
                </button>
              </div>
            </div>
          )}

          {/* Panel Body */}
          <div className="tn-scroll flex-1 overflow-y-auto overscroll-contain p-4">
              {activeTab === 'search' && (
                <SearchPanel
                  query={searchQuery}
                  onQueryChange={setSearchQuery}
                  searching={searching}
                  searchError={searchError}
                  results={searchResults}
                  activeCategory={activeCategory}
                  nearbyLoading={nearbyLoading}
                  onSelectResult={handleSelectSearchResult}
                  onCategoryClick={handleCategoryClick}
                  onClearCategory={() => {
                    setActiveCategory(null);
                    setNearbyPois([]);
                    setSearchResults([]);
                  }}
                  onPresetClick={handlePresetClick}
                  onRouteTo={(item) => {
                    const dest = { lat: item.lat, lng: item.lng, label: item.name };
                    setDestination(dest);
                    if (!origin && gps.lat !== null && gps.lng !== null) {
                      setOrigin({ lat: gps.lat, lng: gps.lng, label: 'My GPS Location' });
                    }
                    setActiveTab('directions');
                    setSidebarOpen(true);
                  }}
                />
              )}

              {activeTab === 'directions' && (
                <DirectionsPanel
                  mode={travelMode}
                  onModeChange={(m) => {
                    setTravelMode(m);
                    if (origin && destination) runRouting(m, origin, destination);
                  }}
                  origin={origin}
                  destination={destination}
                  waypoints={waypoints}
                  onOriginChange={setOrigin}
                  onDestinationChange={setDestination}
                  onWaypointsChange={setWaypoints}
                  onSwap={() => {
                    const prevO = origin;
                    const prevD = destination;
                    const reversedWps = [...waypoints].reverse();
                    setOrigin(prevD);
                    setDestination(prevO);
                    setWaypoints(reversedWps);
                    if (prevO && prevD) runRouting(travelMode, prevD, prevO, reversedWps);
                  }}
                  onUseMyGps={() => {
                    if (gps.lat !== null && gps.lng !== null) {
                      setOrigin({ lat: gps.lat, lng: gps.lng, label: 'My GPS Location' });
                    } else {
                      startGpsTracking();
                      showToast('Requesting GPS fix for starting point…');
                    }
                  }}
                  routes={routes}
                  selectedRouteIndex={selectedRouteIndex}
                  onSelectRoute={setSelectedRouteIndex}
                  routing={routing}
                  routeError={routeError}
                  elevationProfile={routeElevProfile}
                  elevationLoading={routeElevLoading}
                  onCompute={() => runRouting()}
                  onClearRoute={() => {
                    setRoutes([]);
                    setOrigin(null);
                    setDestination(null);
                    setWaypoints([]);
                    setRouteElevProfile(null);
                    setRouteError(null);
                  }}
                  onFocusStep={(lng, lat) => {
                    mapControllerRef.current?.flyTo({ lat, lng, zoom: 16, durationMs: 900 });
                  }}
                  onSaveRoute={async (route) => {
                    if (!origin || !destination) return;
                    const saved = await saveRouteToDb({
                      name: `${origin.label || 'Start'} → ${destination.label || 'Destination'}`,
                      mode: route.profile,
                      originLabel: origin.label || formatCoordDecimal(origin.lat, origin.lng),
                      originLat: origin.lat,
                      originLng: origin.lng,
                      destLabel: destination.label || formatCoordDecimal(destination.lat, destination.lng),
                      destLat: destination.lat,
                      destLng: destination.lng,
                      distanceM: route.distanceM,
                      durationS: route.durationS,
                      geometryJson: JSON.stringify(route.geometry),
                    });
                    setSavedRoutes((prev) => [saved, ...prev]);
                  }}
                  isSignedIn={Boolean(authUser)}
                  hasGps={gps.lat !== null && gps.lng !== null}
                />
              )}

              {activeTab === 'layers' && (
                <LayersPanel
                  layers={layers}
                  providerStatus={providerStatus}
                  googleMapsConfigured={Boolean(GOOGLE_MAPS_API_KEY)}
                  radarFrames={radarFrames}
                  radarFrameIndex={radarFrameIndex}
                  radarPlaying={radarPlaying}
                  radarLoading={radarLoading}
                  onRadarFrameChange={setRadarFrameIndex}
                  onToggleRadarPlay={() => setRadarPlaying((p) => !p)}
                  onChange={(patch) => {
                    setIsOrbiting(false);
                    setLayers((prev) => ({ ...prev, ...patch }));
                  }}
                  onOpenAttribution={() => setShowAttribution(true)}
                />
              )}

              {activeTab === 'places' && (
                <PlacesPanel
                  isSignedIn={Boolean(authUser)}
                  markers={customMarkers}
                  savedRoutes={savedRoutes}
                  historyPoints={historyPoints}
                  importedGeo={importedGeo}
                  tours={tours}
                  activeTourId={activeTourId}
                  onSignIn={handleSignIn}
                  onImportGeoLayer={(layer) => {
                    setImportedGeo((prev) => [...prev, layer]);
                    if (layer.bounds && mapControllerRef.current) {
                      mapControllerRef.current.fitBounds({
                        west: layer.bounds[0],
                        south: layer.bounds[1],
                        east: layer.bounds[2],
                        north: layer.bounds[3],
                        paddingPx: 60,
                        durationMs: 1200,
                      });
                    }
                  }}
                  onRemoveGeoLayer={(id) =>
                    setImportedGeo((prev) => prev.filter((l) => l.id !== id))
                  }
                  onFitGeoLayer={(layer) => {
                    if (layer.bounds && mapControllerRef.current) {
                      mapControllerRef.current.fitBounds({
                        west: layer.bounds[0],
                        south: layer.bounds[1],
                        east: layer.bounds[2],
                        north: layer.bounds[3],
                        paddingPx: 60,
                        durationMs: 1100,
                      });
                    }
                  }}
                  onToursChange={setTours}
                  onCaptureCurrentStop={() => {
                    const c = cameraRef.current;
                    return {
                      lat: c.lat,
                      lng: c.lng,
                      zoom: c.zoom,
                      pitch: c.pitch,
                      bearing: c.bearing,
                    };
                  }}
                  onPlayTour={playTour}
                  onStopTour={stopTour}
                  onPreviewStop={(stop: TourStop) => {
                    stopTour();
                    mapControllerRef.current?.flyTo({
                      lat: stop.lat,
                      lng: stop.lng,
                      zoom: stop.zoom,
                      pitch: stop.pitch,
                      bearing: stop.bearing,
                      durationMs: 1200,
                    });
                  }}
                  onSelectMarker={(m) => {
                    handleSelectSearchResult({
                      id: `marker-${m.id}`,
                      name: m.title,
                      displayName: m.description || 'Saved custom marker',
                      category: m.category,
                      type: 'Saved Pin',
                      lat: m.lat,
                      lng: m.lng,
                      source: 'coordinates',
                    });
                  }}
                  onDeleteMarker={async (id) => {
                    await deleteMarker(id);
                    setCustomMarkers((prev) => prev.filter((m) => m.id !== id));
                  }}
                  onLoadRoute={(r) => {
                    try {
                      const geom = JSON.parse(r.geometryJson) as GeoJsonLineString;
                      setOrigin({ lat: r.originLat, lng: r.originLng, label: r.originLabel });
                      setDestination({ lat: r.destLat, lng: r.destLng, label: r.destLabel });
                      setTravelMode(r.mode);
                      setRoutes([
                        {
                          id: `saved-${r.id}`,
                          summary: r.name,
                          distanceM: r.distanceM,
                          durationS: r.durationS,
                          geometry: geom,
                          steps: [],
                          profile: r.mode,
                          provider: 'Saved Route',
                        },
                      ]);
                      setSelectedRouteIndex(0);
                      setActiveTab('directions');
                      const coords = geom.coordinates;
                      if (coords.length >= 2 && mapControllerRef.current) {
                        mapControllerRef.current.flyTo({
                          lat: coords[Math.floor(coords.length / 2)][1],
                          lng: coords[Math.floor(coords.length / 2)][0],
                          zoom: 12.5,
                          durationMs: 1200,
                        });
                      }
                    } catch {
                      showToast('Could not parse saved route geometry.');
                    }
                  }}
                  onDeleteRoute={async (id) => {
                    await deleteSavedRoute(id);
                    setSavedRoutes((prev) => prev.filter((r) => r.id !== id));
                  }}
                />
              )}

              {activeTab === 'profile' && (
                <GpsSharingPanel
                  gps={gps}
                  onStartTracking={startGpsTracking}
                  onStopTracking={stopGpsTracking}
                  onUseApproximateLocation={locateByIpFallback}
                  onOpenSearch={() => setActiveTab('search')}
                  onCenterOnGps={() => {
                    if (gps.lat !== null && gps.lng !== null) {
                      setLayers((l) => ({ ...l, autoRotate: false }));
                      mapControllerRef.current?.flyTo({
                        lat: gps.lat,
                        lng: gps.lng,
                        zoom: gps.source === 'ip' ? 11.5 : 16,
                        pitch: 0,
                        durationMs: 1100,
                      });
                    }
                  }}
                  onToggleHistoryConsent={(enabled) =>
                    setGps((g) => ({
                      ...g,
                      consentHistory: enabled,
                      sessionId: enabled ? g.sessionId || `sess-${Date.now()}` : g.sessionId,
                    }))
                  }
                  historyPoints={historyPoints}
                  onClearHistory={async () => {
                    await wipeLocationHistory();
                    setHistoryPoints([]);
                    showToast('Location history cleared.');
                  }}
                  isSignedIn={Boolean(authUser)}
                  userEmail={authUser?.email ?? null}
                  profile={profile}
                  onSignIn={handleSignIn}
                  onSignOut={handleSecureSignOut}
                  onOpenSecurityCenter={() => {
                    setSidebarOpen(false);
                    setSecurityCenterOpen(true);
                  }}
                  onToggleSharing={async (enabled, label) => {
                    const updated = await updateSharingSettings(enabled, label);
                    setProfile(updated);
                    showToast(enabled ? 'Live location sharing enabled.' : 'Location sharing paused.');
                  }}
                  myShares={myShares}
                  onAuthorizeEmail={async (email, hours) => {
                    const share = await authorizeShareEmail(email, hours);
                    setMyShares((prev) => [share, ...prev]);
                  }}
                  onRevokeShare={async (id) => {
                    await revokeShare(id);
                    setMyShares((prev) => prev.filter((s) => s.id !== id));
                    showToast('Share access revoked.');
                  }}
                  sharedWithMe={sharedWithMe}
                  onRefreshShared={async () => {
                    const list = await fetchSharedWithMe();
                    setSharedWithMe(list);
                  }}
                  onFlyToShared={(u) => {
                    if (u.lastLat !== null && u.lastLng !== null) {
                      mapControllerRef.current?.flyTo({
                        lat: u.lastLat,
                        lng: u.lastLng,
                        zoom: 15.5,
                        durationMs: 1300,
                      });
                    }
                  }}
                />
              )}
              {activeTab === 'settings' && (
                <SettingsPanel
                  layers={layers}
                  isFullscreen={isFullscreen}
                  measureActive={measureActive}
                  isOrbiting={isOrbiting}
                  useGoogleEngine={useGoogleEngine}
                  beaconLive={Boolean(beaconState?.latest)}
                  onChangeLayers={(patch) => {
                    setIsOrbiting(false);
                    setLayers((prev) => ({ ...prev, ...patch }));
                  }}
                  onToggleFullscreen={toggleFullscreen}
                  onOpenDirections={() => {
                    setActiveTab('directions');
                    setSidebarOpen(true);
                  }}
                  onToggleMeasure={() => {
                    setMeasureActive((prev) => {
                      if (prev) setMeasurePoints([]);
                      return !prev;
                    });
                    if (window.innerWidth < 768) setSidebarOpen(false);
                  }}
                  onOpenStreetView={() => {
                    setSidebarOpen(false);
                    openStreetLevel(
                      selectedPlace?.name || 'Current Map View',
                      selectedPlace ? selectedPlace.lat : camera.lat,
                      selectedPlace ? selectedPlace.lng : camera.lng,
                    );
                  }}
                  onResetOrbit={() => {
                    setIsOrbiting(false);
                    const w = typeof window !== 'undefined' ? window.innerWidth : 1280;
                    setLayers((l) => ({ ...l, is3DGlobe: true, autoRotate: true }));
                    mapControllerRef.current?.flyTo({
                      lat: 13.5,
                      lng: 14.5,
                      zoom: w < 480 ? 1.45 : w < 768 ? 1.85 : 2.35,
                      pitch: 0,
                      bearing: 0,
                      durationMs: 1400,
                    });
                    if (window.innerWidth < 768) setSidebarOpen(false);
                  }}
                  onToggleOrbit={() => {
                    handleToggleOrbit();
                    if (window.innerWidth < 768) setSidebarOpen(false);
                  }}
                  onOpenSpaceTrack={() => {
                    setSidebarOpen(false);
                    setSpaceTrackTab('device');
                    setSpaceTrackOpen(true);
                  }}
                  onOpenSolarView={() => {
                    setSidebarOpen(false);
                    setShowSolarView(true);
                  }}
                  onOpenSecurityCenter={() => {
                    setSidebarOpen(false);
                    setSecurityCenterOpen(true);
                  }}
                  onOpenAttribution={() => {
                    setSidebarOpen(false);
                    setShowAttribution(true);
                  }}
                />
              )}
          </div>
        </aside>
      )}

      {/* Single Minimal Right-Edge Control Rail (NO Duplicates: 1 Zoom Pair, 1 GPS, 1 Compass) */}
      {!streetOpen && !showSolarView && (
        <div
          className={`fixed right-3 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-20 flex-col items-center gap-2 md:bottom-14 md:right-4 ${
            selectedPlace || sidebarOpen ? 'hidden md:flex' : 'flex'
          }`}
        >
          {/* Single Zoom In / Out Control */}
          <div className="tn-glass-strong flex flex-col items-center overflow-hidden rounded-2xl">
            <button
              type="button"
              onClick={() => {
                setIsOrbiting(false);
                mapControllerRef.current?.zoomIn(250);
              }}
              aria-label="Zoom in"
              title="Zoom in (+)"
              className="flex h-11 w-11 items-center justify-center text-slate-100 transition hover:bg-blue-500/20 hover:text-blue-200 active:bg-blue-600/30"
            >
              <Plus className="h-5 w-5" />
            </button>
            <div className="h-px w-full bg-white/10" />
            <button
              type="button"
              onClick={() => {
                setIsOrbiting(false);
                mapControllerRef.current?.zoomOut(250);
              }}
              aria-label="Zoom out"
              title="Zoom out (−)"
              className="flex h-11 w-11 items-center justify-center text-slate-100 transition hover:bg-blue-500/20 hover:text-blue-200 active:bg-blue-600/30"
            >
              <Minus className="h-5 w-5" />
            </button>
          </div>

          {/* Single GPS / My Location Button */}
          <button
            type="button"
            onClick={handleMyLocationButton}
            title="My GPS location"
            aria-label="My GPS location"
            className={`tn-glass-strong flex h-11 w-11 items-center justify-center rounded-2xl transition active:bg-blue-600/30 ${
              gps.active
                ? 'border-blue-400/80 text-blue-300'
                : 'text-slate-100 hover:border-blue-400/50 hover:text-white'
            }`}
          >
            <LocateFixed className="h-5 w-5" />
          </button>

          {/* Single Compass Reset North Button */}
          <button
            type="button"
            onClick={() => {
              setIsOrbiting(false);
              mapControllerRef.current?.easeTo({ bearing: 0, pitch: 0, durationMs: 600 });
            }}
            title="Reset north and tilt"
            aria-label="Reset compass north"
            className="tn-glass-strong flex h-11 w-11 items-center justify-center rounded-2xl text-slate-100 transition hover:border-blue-400/50 hover:text-white active:bg-blue-600/30"
          >
            <Compass
              className="h-5 w-5 transition-transform duration-150"
              style={{ transform: `rotate(${-camera.bearing}deg)` }}
            />
          </button>
        </div>
      )}

      {/* Distance & Area Measurement Banner (Clears Header Cleanly) */}
      {measureActive && (
        <div className="tn-glass-strong fixed left-1/2 top-[calc(4rem+env(safe-area-inset-top))] z-30 flex max-w-[calc(100vw-1.5rem)] -translate-x-1/2 items-center gap-3 rounded-2xl px-4 py-2 shadow-xl md:top-4">
          <Ruler className="h-4 w-4 shrink-0 text-amber-400" />
          <div className="min-w-0 text-xs">
            <div className="truncate font-mono font-semibold tabular-nums text-white">
              {measurePoints.length < 2
                ? 'Tap map to measure'
                : formatDistance(measureTotalM)}
              {measurePoints.length >= 3 && (
                <span className="ml-1.5 text-amber-300">
                  · {formatArea(measureAreaSqM)}
                </span>
              )}
            </div>
            <div className="text-[10px] text-slate-400">
              {measurePoints.length} point{measurePoints.length === 1 ? '' : 's'}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1 border-l border-white/10 pl-2">
            <button
              type="button"
              onClick={() => setMeasurePoints((pts) => pts.slice(0, -1))}
              disabled={measurePoints.length === 0}
              aria-label="Undo last point"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 disabled:opacity-40"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setMeasureActive(false);
                setMeasurePoints([]);
              }}
              aria-label="Close measurement"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Compact Device Group Filter Bar (shown only when groups exist) */}
      {availableDeviceGroups.length > 0 && !plottedDeviceTrail && !drawingZone && !measureActive && !commandSuiteOpen && (
        <div className="tn-glass-strong fixed left-1/2 top-[calc(4.25rem+env(safe-area-inset-top))] z-20 flex max-w-[calc(100vw-1.5rem)] -translate-x-1/2 items-center gap-1 overflow-x-auto rounded-xl border border-white/10 p-1 text-[11px] shadow-lg md:top-4">
          <button
            type="button"
            onClick={() => setMapGroupFilter('all')}
            className={`shrink-0 rounded-lg px-2.5 py-1 font-medium transition ${
              mapGroupFilter === 'all'
                ? 'bg-blue-600 text-white'
                : 'text-slate-300 hover:bg-white/10 hover:text-white'
            }`}
          >
            All devices
          </button>
          {availableDeviceGroups.map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => setMapGroupFilter(g)}
              className={`shrink-0 rounded-lg px-2.5 py-1 font-medium transition ${
                mapGroupFilter === g
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              {g}
            </button>
          ))}
        </div>
      )}

      {/* Interactive Device Trail Playback Bar */}
      {plottedDeviceTrail && plottedTripSummary && plottedTripSummary.ordered.length > 0 && !drawingZone && !measureActive && (() => {
        const ordered = plottedTripSummary.ordered;
        const maxIdx = ordered.length - 1;
        const safeIdx = Math.min(Math.max(0, trailPlaybackIdx), maxIdx);
        const curr = ordered[safeIdx];
        const currSpeedKmh =
          typeof curr.speedMps === 'number' && Number.isFinite(curr.speedMps)
            ? Math.round(curr.speedMps * 3.6)
            : null;
        return (
          <div className="tn-glass-strong fixed left-1/2 top-[calc(4.25rem+env(safe-area-inset-top))] z-30 w-[min(94vw,460px)] -translate-x-1/2 rounded-2xl border border-sky-400/40 px-3.5 py-2.5 text-xs text-slate-100 shadow-2xl md:top-4">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0 flex items-center gap-2">
                <span className={`h-2 w-2 shrink-0 rounded-full ${trailPlaying ? 'bg-emerald-400 animate-pulse' : 'bg-sky-400'}`} />
                <span className="truncate font-semibold text-white">
                  {plottedDeviceTrail.deviceName}
                </span>
                <span className="hidden shrink-0 font-mono text-[10px] text-slate-400 sm:inline">
                  {formatDistanceKm(plottedTripSummary.totalDistanceKm)} · {plottedTripSummary.stops.length} stop{plottedTripSummary.stops.length === 1 ? '' : 's'}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() =>
                    mapControllerRef.current?.flyTo({
                      lat: curr.lat,
                      lng: curr.lng,
                      zoom: 14,
                      pitch: 35,
                      durationMs: 700,
                    })
                  }
                  aria-label="Center on playback cursor"
                  title="Center on cursor"
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white"
                >
                  <LocateFixed className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTrailPlaying(false);
                    setPlottedDeviceTrail(null);
                  }}
                  aria-label="Close trail playback"
                  title="Close playback"
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {ordered.length >= 2 && (
              <div className="mt-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (!trailPlaying && safeIdx >= maxIdx) {
                      setTrailPlaybackIdx(0);
                    }
                    setTrailPlaying((p) => !p);
                  }}
                  aria-label={trailPlaying ? 'Pause playback' : 'Play trail'}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white hover:bg-blue-500"
                >
                  {trailPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTrailPlaying(false);
                    setTrailPlaybackIdx(0);
                  }}
                  aria-label="Restart playback"
                  title="Restart"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
                >
                  <RotateCcw className="h-3 w-3" />
                </button>
                <input
                  type="range"
                  min={0}
                  max={maxIdx}
                  value={safeIdx}
                  onChange={(e) => {
                    setTrailPlaying(false);
                    setTrailPlaybackIdx(Number(e.target.value));
                  }}
                  aria-label="Trail playback position"
                  className="h-1.5 flex-1 cursor-pointer accent-sky-400"
                />
                <button
                  type="button"
                  onClick={() =>
                    setTrailSpeed((s) => (s === 1 ? 2 : s === 2 ? 4 : s === 4 ? 8 : 1))
                  }
                  title="Playback speed"
                  className="w-9 shrink-0 rounded-md border border-white/10 bg-white/5 py-1 text-center font-mono text-[10px] font-semibold text-sky-300 hover:bg-white/10"
                >
                  {trailSpeed}×
                </button>
              </div>
            )}

            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-slate-400 tabular-nums">
              <span>
                {new Date(curr.recordedAt).toLocaleString()} ({safeIdx + 1}/{ordered.length})
              </span>
              <span className="text-slate-300">
                {curr.lat.toFixed(4)}, {curr.lng.toFixed(4)}
                {currSpeedKmh !== null ? ` · ${currSpeedKmh} km/h` : ''}
                {curr.batteryPct != null ? ` · ${curr.batteryPct}%` : ''}
              </span>
            </div>
          </div>
        );
      })()}

      {/* Interactive Click-to-Draw Polygon Geofence Toolbar */}
      {drawingZone && (
        <div className="tn-glass-strong fixed left-1/2 top-[calc(4.25rem+env(safe-area-inset-top))] z-30 flex max-w-[calc(100vw-1.25rem)] -translate-x-1/2 items-center gap-2.5 rounded-2xl border border-blue-400/40 px-3.5 py-2 shadow-xl md:top-4">
          <Pentagon className="h-4 w-4 shrink-0 text-blue-400" />
          <div className="min-w-0 text-xs">
            <div className="truncate font-semibold text-white">
              Draw Zone · <span className="font-mono text-blue-300">{zoneDraftPoints.length} pts</span>
            </div>
            <div className="truncate text-[10px] text-slate-400">
              {zoneDraftPoints.length < 3
                ? `Tap ${3 - zoneDraftPoints.length} more point${3 - zoneDraftPoints.length === 1 ? '' : 's'} on globe`
                : 'Tap more points or Finish Zone'}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1 border-l border-white/10 pl-2">
            <button
              type="button"
              onClick={() => setZoneDraftPoints((pts) => pts.slice(0, -1))}
              disabled={zoneDraftPoints.length === 0}
              aria-label="Undo last vertex"
              title="Undo"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 disabled:opacity-40"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={zoneDraftPoints.length < 3}
              onClick={() => {
                const coords = zoneDraftPoints.map((p) => [p.lng, p.lat]);
                const ring = [...coords, coords[0]];
                const centerLat =
                  zoneDraftPoints.reduce((sum, p) => sum + p.lat, 0) / zoneDraftPoints.length;
                const centerLng =
                  zoneDraftPoints.reduce((sum, p) => sum + p.lng, 0) / zoneDraftPoints.length;
                setDraftZonePolygon({
                  geometryJson: JSON.stringify({ type: 'Polygon', coordinates: [ring] }),
                  centerLat,
                  centerLng,
                });
                setDrawingZone(false);
                setZoneDraftPoints([]);
                setCommandInitialModule('geofences');
                setCommandSuiteOpen(true);
                setModuleHash('geofences');
              }}
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-blue-600 px-2.5 text-[11px] font-semibold text-white transition hover:bg-blue-500 disabled:opacity-40"
            >
              <Check className="h-3.5 w-3.5" />
              Finish
            </button>
            <button
              type="button"
              onClick={() => {
                setDrawingZone(false);
                setZoneDraftPoints([]);
                setCommandInitialModule('geofences');
                setCommandSuiteOpen(true);
                setModuleHash('geofences');
              }}
              aria-label="Cancel zone drawing"
              title="Cancel"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Place & 3D Building Inspector Card (Never Overlaps Bottom Nav) */}
      {selectedPlace && !streetOpen && !sidebarOpen && (
        <div className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-3 right-3 z-20 flex justify-center md:bottom-12 md:left-auto md:right-20">
          <div className="tn-scroll max-h-[54dvh] w-full max-w-sm overflow-y-auto rounded-xl">
            <PlaceInspector
              place={selectedPlace}
              building={selectedBuilding}
              elevationM={elevationM}
              elevationLoading={elevationLoading}
              weather={weather}
              weatherLoading={weatherLoading}
              isSignedIn={Boolean(authUser)}
              onCopyShareLink={handleCopyShareLink}
              onDirectionsTo={() => {
                setDestination({
                  lat: selectedPlace.lat,
                  lng: selectedPlace.lng,
                  label: selectedBuilding?.name || selectedPlace.name,
                });
                if (!origin && gps.lat !== null && gps.lng !== null) {
                  setOrigin({ lat: gps.lat, lng: gps.lng, label: 'My GPS Location' });
                }
                setSelectedPlace(null);
                setSelectedBuilding(null);
                setActiveTab('directions');
                setSidebarOpen(true);
              }}
              onOpenStreetView={() =>
                openStreetLevel(
                  selectedBuilding?.name || selectedPlace.name,
                  selectedPlace.lat,
                  selectedPlace.lng,
                )
              }
              onStartMeasureHere={() => {
                setMeasureActive(true);
                setMeasurePoints([{ lat: selectedPlace.lat, lng: selectedPlace.lng }]);
              }}
              onSaveMarker={async (title, category, color) => {
                const created = await createMarker({
                  title,
                  description: selectedPlace.displayName,
                  category,
                  lat: selectedPlace.lat,
                  lng: selectedPlace.lng,
                  elevationM,
                  color,
                });
                setCustomMarkers((prev) => [created, ...prev]);
                showToast(`Saved "${created.title}" to your map.`);
              }}
              onClose={() => {
                setSelectedPlace(null);
                setSelectedBuilding(null);
              }}
            />
          </div>
        </div>
      )}

      {/* Desktop Bottom Telemetry & Attribution Strip (Hidden on Mobile for Clean Full-Bleed Globe) */}
      <div className="pointer-events-none fixed bottom-2.5 right-4 z-10 hidden items-center gap-2.5 text-[11px] text-slate-300 md:flex">
        {(() => {
          const latRad = (camera.lat * Math.PI) / 180;
          const mPerPx = Math.max(0.01, (156543.03392 * Math.max(0.05, Math.cos(latRad))) / Math.pow(2, camera.zoom));
          const steps = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000, 1000000, 2000000, 5000000];
          const chosenM = steps.find((s) => s / mPerPx >= 42) ?? steps[steps.length - 1];
          const widthPx = Math.min(110, Math.max(36, Math.round(chosenM / mPerPx)));
          const label = chosenM >= 1000 ? `${chosenM / 1000} km` : `${chosenM} m`;
          return (
            <div className="tn-glass pointer-events-auto flex items-center gap-2 rounded-lg px-2.5 py-1 font-mono tabular-nums">
              <div className="h-1.5 rounded-sm border-x border-b border-blue-400" style={{ width: `${widthPx}px` }} />
              <span className="text-[10px] text-slate-200">{label}</span>
            </div>
          );
        })()}

        <div className="tn-glass pointer-events-auto flex items-center gap-2 rounded-lg px-2.5 py-1 font-mono tabular-nums">
          <Clock className="h-3 w-3 text-blue-400" />
          <span className="text-slate-200">{nowClock.toISOString().slice(11, 19)} UTC</span>
        </div>

        <div className="tn-glass pointer-events-auto flex items-center gap-2 rounded-lg px-2.5 py-1 font-mono tabular-nums">
          {tilesLoading && <Loader2 className="h-3 w-3 animate-spin text-blue-400" />}
          <span>
            {formatCoordDecimal(
              cursorCoord ? cursorCoord.lat : camera.lat,
              cursorCoord ? cursorCoord.lng : camera.lng,
            )}
          </span>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span>z{camera.zoom.toFixed(1)}</span>
        </div>

        <button
          type="button"
          onClick={() => setShowAttribution(true)}
          className="tn-glass pointer-events-auto inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[10px] text-slate-300 transition hover:text-white"
        >
          <Info className="h-3 w-3 text-blue-400" />
          <span>
            {useGoogleEngine
              ? 'Google Maps Platform · Open-Meteo · OSRM'
              : 'Esri · OpenFreeMap · OSM · Open-Meteo · OSRM'}
          </span>
        </button>
      </div>

      {/* Subtle Loading Indicator Below Header */}
      {tilesLoading && !streetOpen && !showSolarView && !measureActive && !drawingZone && !activeTourId && (
        <div className="tn-glass pointer-events-none fixed left-1/2 top-[calc(4rem+env(safe-area-inset-top))] z-20 flex -translate-x-1/2 items-center gap-2 rounded-xl px-3 py-1.5 text-[11px] font-medium text-blue-200 shadow-lg whitespace-nowrap md:top-4">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-400" />
          Loading imagery…
        </div>
      )}

      {/* Primary 5-Item Bottom Navigation (Explore | Search | Layers | Saved | Profile) */}
      <nav
        aria-label="Primary navigation"
        className="fixed bottom-0 left-0 right-0 z-40 border-t border-blue-400/15 bg-[#050811]/92 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden"
      >
        <div className="grid h-16 grid-cols-5 items-center px-1">
          {(
            [
              { id: 'explore', label: 'Explore', icon: Globe },
              { id: 'search', label: 'Search', icon: Search },
              { id: 'layers', label: 'Layers', icon: Layers },
              { id: 'places', label: 'Saved', icon: Bookmark },
              { id: 'profile', label: 'Profile', icon: UserIcon },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const isExploreActive = id === 'explore' && !sidebarOpen;
            const isTabActive =
              id !== 'explore' &&
              sidebarOpen &&
              (activeTab === id || (id === 'search' && activeTab === 'directions'));
            const active = isExploreActive || isTabActive;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  if (id === 'explore') {
                    setSidebarOpen(false);
                    return;
                  }
                  if (sidebarOpen && activeTab === id) {
                    setSidebarOpen(false);
                  } else {
                    setSelectedPlace(null);
                    setSelectedBuilding(null);
                    setActiveTab(id);
                    setSidebarOpen(true);
                  }
                }}
                aria-current={active ? 'page' : undefined}
                className={`relative flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-xl transition whitespace-nowrap ${
                  active
                    ? 'text-blue-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-1 h-0.5 w-6 rounded-full bg-blue-400"
                  />
                )}
                <Icon className={`h-5 w-5 ${active ? 'text-blue-300' : 'text-slate-400'}`} />
                <span className="text-[11px] font-medium leading-none">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Desktop Left Bottom Quick Tabs (Synced with Mobile 5-Tab IA) */}
      <nav
        aria-label="Desktop navigation"
        className="tn-glass-strong fixed bottom-4 left-4 z-30 hidden items-center gap-1 rounded-2xl p-1 md:flex"
      >
        {(
          [
            { id: 'explore', label: 'Explore', icon: Globe },
            { id: 'search', label: 'Search', icon: Search },
            { id: 'layers', label: 'Layers', icon: Layers },
            { id: 'places', label: 'Saved', icon: Bookmark },
            { id: 'profile', label: 'Profile', icon: UserIcon },
          ] as const
        ).map(({ id, label, icon: Icon }) => {
          const active =
            (id === 'explore' && !sidebarOpen) ||
            (id !== 'explore' &&
              sidebarOpen &&
              (activeTab === id || (id === 'search' && activeTab === 'directions')));
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                if (id === 'explore') {
                  setSidebarOpen(false);
                  return;
                }
                if (sidebarOpen && activeTab === id) setSidebarOpen(false);
                else {
                  setActiveTab(id);
                  setSidebarOpen(true);
                }
              }}
              className={`flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium transition whitespace-nowrap ${
                active
                  ? 'bg-blue-600/25 text-blue-200'
                  : 'text-slate-300 hover:bg-white/5 hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          );
        })}
      </nav>

      {/* Subtle Toast / Tile Warning (Positioned Cleanly Above Bottom Nav) */}
      {(toast || tileError) && (
        <div className="tn-glass-strong fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-1/2 z-50 max-w-[calc(100vw-1.5rem)] -translate-x-1/2 rounded-xl px-4 py-2 text-center text-xs text-slate-100 shadow-lg md:bottom-16">
          {toast || tileError}
        </div>
      )}

      {/* Active 3D Flyover Tour Playback Banner */}
      {activeTourId && activeTourStopLabel && (
        <div className="tn-glass-strong fixed left-1/2 top-[calc(4rem+env(safe-area-inset-top))] z-30 flex max-w-[calc(100vw-1.5rem)] -translate-x-1/2 items-center gap-2.5 rounded-2xl border border-blue-400/50 px-3.5 py-2 text-xs text-blue-100 shadow-2xl md:top-4">
          <span className="h-2 w-2 shrink-0 rounded-full bg-blue-400 animate-pulse" />
          <span className="truncate font-medium">
            {activeTourStopLabel}
          </span>
          <button
            type="button"
            onClick={stopTour}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-500"
          >
            <Square className="h-2.5 w-2.5 fill-current" />
            Stop
          </button>
        </div>
      )}

      {/* Offline Connectivity Indicator */}
      <OfflineIndicator />

      {/* Street-Level Licensed Imagery & Google Street View Studio */}
      {streetOpen && streetTarget && (
        <StreetLevelViewer
          locationLabel={streetTarget.label}
          lat={streetTarget.lat}
          lng={streetTarget.lng}
          loading={streetLoading}
          data={streetData}
          googleMapsApiKey={GOOGLE_MAPS_API_KEY}
          onExpandRadius={(r) =>
            openStreetLevel(streetTarget.label, streetTarget.lat, streetTarget.lng, r)
          }
          onFocusItem={handleFocusStreetItem}
          onClose={() => setStreetOpen(false)}
        />
      )}

      {/* Imagery Sources & Availability Modal */}
      {showAttribution && (
        <AttributionModal
          providerStatus={providerStatus}
          onClose={() => setShowAttribution(false)}
        />
      )}

      {/* Real-Time Neighboring Planets Orbital Satellite View */}
      {showSolarView && (
        <SolarNeighborView onClose={() => setShowSolarView(false)} />
      )}

      {/* OMNIVEX Security Center & Admin Security Dashboard */}
      {securityCenterOpen && (
        <SecurityCenterModal
          profile={profile}
          userEmail={authUser?.email ?? null}
          isSignedIn={Boolean(authUser)}
          onSignIn={handleSignIn}
          onSecureSignOut={handleSecureSignOut}
          onRefreshProfile={hydrateUserData}
          onClose={() => {
            setSecurityCenterOpen(false);
            setModuleHash(null);
          }}
        />
      )}

      {/* OMNIVEX 12-Module Command Suite */}
      <CommandSuite
        open={commandSuiteOpen}
        initialModule={commandInitialModule}
        onClose={() => {
          setCommandSuiteOpen(false);
          setModuleHash(null);
        }}
        onModuleChange={(mod) => {
          setCommandInitialModule(mod);
          setModuleHash(mod);
        }}
        profile={profile}
        providerStatus={providerStatus}
        mapCenter={{ lat: camera.lat, lng: camera.lng }}
        wsStatus={wsStatus}
        refreshTick={commandRefreshTick}
        draftPolygon={draftZonePolygon}
        onClearDraftPolygon={() => setDraftZonePolygon(null)}
        onStartDrawPolygon={() => {
          setCommandSuiteOpen(false);
          setModuleHash(null);
          setSidebarOpen(false);
          setMeasureActive(false);
          setSelectedPlace(null);
          setSelectedBuilding(null);
          setZoneDraftPoints([]);
          setDrawingZone(true);
          showToast('Tap 3+ points on the globe to outline your zone.');
        }}
        onJumpToLocation={(lat, lng, label) => {
          setLayers((l) => ({ ...l, autoRotate: false, showSharedUsers: true }));
          mapControllerRef.current?.flyTo({
            lat,
            lng,
            zoom: 14,
            pitch: 45,
            durationMs: 1200,
          });
          showToast(`Focused: ${label}`);
        }}
        onOpenSecurityCenter={() => {
          setSecurityCenterOpen(true);
          setModuleHash('security');
        }}
        onOpenClassicSettings={() => {
          setActiveTab('settings');
          setSidebarOpen(true);
        }}
        onToggleDayNight={() => setLayers((l) => ({ ...l, showDayNight: !l.showDayNight }))}
        onSwitchBaseStyle={(style) => setLayers((l) => ({ ...l, baseStyle: style, is3DGlobe: true }))}
        onDevicesUpdated={(devs, zns) => {
          setRegisteredDevices(devs);
          setGeofenceZones(zns);
        }}
        onPlotHistoryTrail={(deviceName, points) => {
          if (points.length === 0) return;
          const trip = analyzeDeviceTrail(points);
          setPlottedDeviceTrail({ deviceName, points: trip.ordered });
          setTrailPlaybackIdx(trip.ordered.length - 1);
          setTrailPlaying(false);
          setLayers((l) => ({ ...l, autoRotate: false, showSharedUsers: true }));
          const latest = trip.ordered[trip.ordered.length - 1];
          mapControllerRef.current?.flyTo({
            lat: latest.lat,
            lng: latest.lng,
            zoom: 13,
            pitch: 35,
            durationMs: 1100,
          });
          showToast(
            `Ready for playback: ${trip.ordered.length} pts · ${formatDistanceKm(trip.totalDistanceKm)} · ${trip.stops.length} stop${trip.stops.length === 1 ? '' : 's'}.`,
          );
        }}
        onAccountDeleted={() => {
          void handleSecureSignOut();
          showToast('Account and all associated data deleted.');
        }}
      />

      {/* Space & Consent-Based Mobile Device Tracker Modal */}
      {spaceTrackOpen && (
        <SpaceTrackModal
          initialTab={spaceTrackTab}
          iss={issPosition}
          showIssOnMap={showIssOnMap}
          followIss={followIss}
          onToggleShowIss={() => setShowIssOnMap((v) => !v)}
          onToggleFollowIss={() => {
            setFollowBeacon(false);
            setFollowIss((v) => !v);
          }}
          onViewEarthFromSpace={() => {
            setFollowIss(false);
            setFollowBeacon(false);
            setIsOrbiting(false);
            setLayers((l) => ({ ...l, is3DGlobe: true, showDayNight: true, autoRotate: true }));
            mapControllerRef.current?.flyTo({
              lat: cameraRef.current.lat,
              lng: cameraRef.current.lng,
              zoom: 2.2,
              pitch: 0,
              bearing: 0,
              durationMs: 1400,
            });
          }}
          onFlyToIss={() => {
            if (!issPosition) return;
            setFollowBeacon(false);
            setShowIssOnMap(true);
            setIsOrbiting(false);
            setLayers((l) => ({ ...l, is3DGlobe: true, autoRotate: false }));
            mapControllerRef.current?.flyTo({
              lat: issPosition.lat,
              lng: issPosition.lng,
              zoom: 3.4,
              pitch: 24,
              durationMs: 1300,
            });
          }}
          onOpenSolarView={() => setShowSolarView(true)}
          beaconSession={beaconSession}
          beaconState={beaconState}
          beaconCreating={beaconCreating}
          followBeacon={followBeacon}
          onCreateBeacon={async (label) => {
            setBeaconCreating(true);
            try {
              const session = await createDeviceBeacon(label);
              setBeaconSession(session);
              setFollowIss(false);
              setFollowBeacon(true);
            } catch {
              showToast('Could not create pairing link. Please retry.');
            } finally {
              setBeaconCreating(false);
            }
          }}
          onRevokeBeacon={async () => {
            if (beaconSession) {
              await revokeDeviceBeacon(beaconSession.id, beaconSession.readKey);
            }
            setBeaconSession(null);
            setBeaconState(null);
            setFollowBeacon(false);
            showToast('Device pairing stopped and revoked.');
          }}
          onToggleFollowBeacon={() => {
            setFollowIss(false);
            setFollowBeacon((v) => !v);
          }}
          onFlyToBeacon={() => {
            if (!beaconState?.latest) return;
            setFollowIss(false);
            setIsOrbiting(false);
            setLayers((l) => ({ ...l, autoRotate: false }));
            mapControllerRef.current?.flyTo({
              lat: beaconState.latest.lat,
              lng: beaconState.latest.lng,
              zoom: 16,
              pitch: 38,
              durationMs: 1200,
            });
          }}
          onClose={() => setSpaceTrackOpen(false)}
        />
      )}
    </div>
  );
}
