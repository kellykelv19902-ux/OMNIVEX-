export type MapBaseStyle = 'satellite' | 'standard' | 'hybrid' | 'terrain' | 'dark';
export type TravelMode = 'driving' | 'walking' | 'cycling';
export type SidebarTab = 'search' | 'directions' | 'layers' | 'places' | 'profile' | 'settings';

export interface GeoPoint {
  lat: number;
  lng: number;
  label?: string;
}

export interface SearchResult {
  id: string;
  name: string;
  displayName: string;
  category: string;
  type: string;
  lat: number;
  lng: number;
  country?: string;
  city?: string;
  boundingBox?: [number, number, number, number]; // [west, south, east, north]
  source: 'coordinates' | 'photon' | 'nominatim';
}

export interface RouteStep {
  instruction: string;
  name: string;
  distanceM: number;
  durationS: number;
  maneuverType: string;
  maneuverModifier?: string;
  location: [number, number]; // [lng, lat]
}

export interface GeoJsonLineString {
  type: 'LineString';
  coordinates: number[][];
}

export interface GeoJsonPolygon {
  type: 'Polygon';
  coordinates: number[][][];
}

export interface GeoJsonPoint {
  type: 'Point';
  coordinates: number[];
}

export type GeoJsonGeometry = GeoJsonLineString | GeoJsonPolygon | GeoJsonPoint;

export interface GeoJsonFeature<G extends GeoJsonGeometry = GeoJsonGeometry> {
  type: 'Feature';
  properties: Record<string, unknown>;
  geometry: G;
}

export interface GeoJsonFeatureCollection<G extends GeoJsonGeometry = GeoJsonGeometry> {
  type: 'FeatureCollection';
  features: Array<GeoJsonFeature<G>>;
}

export interface ComputedRoute {
  id: string;
  summary: string;
  distanceM: number;
  durationS: number;
  geometry: GeoJsonLineString;
  steps: RouteStep[];
  profile: TravelMode;
  provider: string;
}

export interface BuildingSelection {
  id: string;
  name?: string;
  heightM?: number;
  minHeightM?: number;
  levels?: number;
  buildingType?: string;
  lat: number;
  lng: number;
  address?: string;
}

export interface StreetImageryItem {
  id: string;
  title: string;
  imageUrl: string;
  thumbUrl: string;
  lat: number;
  lng: number;
  distanceM: number;
  compassAngle?: number | null;
  capturedAt?: string | null;
  author?: string | null;
  license?: string | null;
  sourceUrl: string;
  source: 'mapillary' | 'wikimedia';
  isPano: boolean;
}

export interface StreetImageryResponse {
  available: boolean;
  providerUsed: 'mapillary' | 'wikimedia' | 'none';
  mapillaryConfigured: boolean;
  radiusM: number;
  note: string;
  items: StreetImageryItem[];
}

export interface CustomMarker {
  id: number;
  userId: number;
  title: string;
  description: string | null;
  category: string;
  lat: number;
  lng: number;
  elevationM: number | null;
  color: string;
  createdAt: string;
}

export interface SavedRoute {
  id: number;
  userId: number;
  name: string;
  mode: TravelMode;
  originLabel: string;
  originLat: number;
  originLng: number;
  destLabel: string;
  destLat: number;
  destLng: number;
  distanceM: number;
  durationS: number;
  geometryJson: string;
  createdAt: string;
}

export interface LocationHistoryPoint {
  id: number;
  sessionId: string;
  lat: number;
  lng: number;
  accuracyM: number | null;
  altitudeM: number | null;
  speedMps: number | null;
  headingDeg: number | null;
  recordedAt: string;
}

export interface LocationShare {
  id: number;
  ownerUserId: number;
  authorizedEmail: string;
  permissionLabel: string;
  shareToken: string;
  isActive: boolean;
  createdAt: string;
  expiresAt: string | null;
}

export interface SharedUserPosition {
  id: number;
  email?: string;
  displayName: string | null;
  shareLabel: string | null;
  sharingEnabled: boolean;
  lastLat: number | null;
  lastLng: number | null;
  lastAccuracyM: number | null;
  signalState?: DeviceSignalState;
  lastHeading: number | null;
  lastSpeedMps?: number | null;
  lastUpdatedAt: string | null;
}

export type UserRole = 'user' | 'analyst' | 'admin';
export type AccountStatus = 'active' | 'suspended';

export interface UserProfile {
  id: number;
  uid: string;
  email: string;
  displayName: string | null;
  sharingEnabled: boolean;
  shareLabel: string | null;
  lastLat: number | null;
  lastLng: number | null;
  lastAccuracyM: number | null;
  lastUpdatedAt: string | null;
  role?: UserRole;
  accountStatus?: AccountStatus;
  emailVerified?: boolean;
  mfaEnabled?: boolean;
  lastLoginAt?: string | null;
}

export interface UserSessionRecord {
  id: number;
  sessionKey: string;
  deviceLabel: string;
  browser: string;
  os: string;
  ipMasked: string;
  authMethod: string;
  createdAt: string;
  lastSeenAt: string;
  revokedAt: string | null;
  isCurrent: boolean;
}

export interface SecurityEventRecord {
  id: number;
  eventType: string;
  severity: 'info' | 'warning' | 'critical';
  summary: string;
  actorLabel: string;
  ipMasked: string;
  createdAt: string;
}

export interface SecurityOverview {
  score: number;
  statusLabel: 'Strong' | 'Good' | 'Needs Attention';
  emailVerified: boolean;
  mfaEnabled: boolean;
  role: UserRole;
  accountStatus: AccountStatus;
  activeSessionCount: number;
  failedLogins24h: number;
  alerts24h: number;
  lastLoginAt: string | null;
  sharingEnabled: boolean;
  recommendations: string[];
}

export interface AdminUserSummary {
  id: number;
  email: string;
  displayName: string | null;
  role: UserRole;
  accountStatus: AccountStatus;
  emailVerified: boolean;
  mfaEnabled: boolean;
  sharingEnabled: boolean;
  lastLoginAt: string | null;
  suspendedReason: string | null;
  createdAt: string;
}

export interface AdminAuditLogRecord {
  id: number;
  actorEmailMasked: string;
  action: string;
  targetUserId: number | null;
  targetLabel: string;
  metadataJson: string;
  createdAt: string;
}

export interface ApiUsageMetric {
  routeGroup: string;
  method: string;
  statusBucket: string;
  requestCount: number;
}

export interface LayerState {
  mapEngine: 'google' | 'open';
  baseStyle: MapBaseStyle;
  is3DGlobe: boolean;
  showTerrain: boolean;
  terrainExaggeration: number;
  showBuildings3D: boolean;
  showBoundaries: boolean;
  showLabels: boolean;
  showDayNight: boolean;
  dayNightHourUtc: number | null; // null = live UTC time
  showRadar: boolean;
  radarOpacity: number;
  showTraffic: boolean;
  showCustomMarkers: boolean;
  showLocationHistory: boolean;
  showSharedUsers: boolean;
  autoRotate: boolean;
  lowBandwidth: boolean;
}

export interface RadarFrame {
  time: number;
  path: string;
  isNowcast: boolean;
  tileUrl: string;
}

export interface RadarResponse {
  available: boolean;
  generated: number | null;
  frames: RadarFrame[];
}

export interface ElevationProfilePoint {
  distanceM: number;
  elevationM: number;
  lat: number;
  lng: number;
}

export interface ElevationProfileResponse {
  points: ElevationProfilePoint[];
  minElevM: number | null;
  maxElevM: number | null;
  totalAscentM: number;
  totalDescentM: number;
}

export interface ImportedGeoLayer {
  id: string;
  name: string;
  format: 'geojson' | 'kml' | 'gpx';
  data: GeoJsonFeatureCollection;
  bounds: [number, number, number, number] | null;
}

export interface TourStop {
  id: string;
  label: string;
  lat: number;
  lng: number;
  zoom: number;
  pitch: number;
  bearing: number;
  durationSec: number;
}

export interface CameraTour {
  id: string;
  name: string;
  stops: TourStop[];
  createdAt: string;
}

export interface IssPosition {
  lat: number;
  lng: number;
  altitudeKm: number;
  velocityKmh: number;
  visibility: string;
  footprintKm: number;
  timestamp: number;
}

export interface DeviceBeaconPoint {
  lat: number;
  lng: number;
  accuracyM: number | null;
  speedMps: number | null;
  headingDeg: number | null;
  timestamp: number;
}

export interface DeviceBeaconSession {
  id: string;
  label: string;
  writeKey: string;
  readKey: string;
  expiresAt: number;
}

export interface DeviceBeaconState {
  id: string;
  label: string;
  active: boolean;
  expiresAt: number;
  latest: DeviceBeaconPoint | null;
  trail: DeviceBeaconPoint[];
}

export interface LiveGpsState {
  active: boolean;
  locating?: boolean;
  source?: 'gps' | 'ip' | null;
  approxLabel?: string | null;
  consentHistory: boolean;
  lat: number | null;
  lng: number | null;
  accuracyM: number | null;
  altitudeM: number | null;
  speedMps: number | null;
  headingDeg: number | null;
  timestamp: number | null;
  error: string | null;
  sessionId: string | null;
}

export interface ProviderStatus {
  mapillaryConfigured: boolean;
  trafficConfigured: boolean;
}

export interface PresetPlace {
  id: string;
  name: string;
  region: string;
  lat: number;
  lng: number;
  zoom: number;
  pitch: number;
  bearing: number;
  globe?: boolean;
  description: string;
}

export interface LocationWeather {
  temperatureC: number | null;
  apparentTempC: number | null;
  humidityPct: number | null;
  windSpeedKmh: number | null;
  windDirDeg: number | null;
  precipitationMm: number | null;
  weatherCode: number | null;
  conditionLabel: string;
  isDay: boolean;
  timezone: string | null;
  localTime: string | null;
  sunrise: string | null;
  sunset: string | null;
}

// ---------------------------------------------------------------------------
// OMNIVEX Command Suite Types (12 Modules)
// ---------------------------------------------------------------------------

export type CommandModuleId =
  | 'overview'
  | 'explorer'
  | 'devices'
  | 'monitoring'
  | 'geofences'
  | 'analytics'
  | 'security'
  | 'alerts'
  | 'register'
  | 'users'
  | 'audit'
  | 'settings';

export type DeviceCategory = 'android' | 'ios' | 'web' | 'enterprise';
export type DeviceSignalState = 'live' | 'delayed' | 'offline' | 'no_signal' | 'revoked';
export type DevicePermissionStatus = 'granted' | 'approximate' | 'prompt' | 'denied';

export interface OrganizationRecord {
  id: number;
  name: string;
  slug: string;
  retentionDays: number;
  createdAt: string;
}

export interface RegisteredDeviceRecord {
  id: number;
  organizationId: number;
  ownerUserId: number;
  deviceUid: string;
  name: string;
  category: DeviceCategory;
  platform: string;
  groupName: string;
  tags: string[];
  consentGranted: boolean;
  consentRecordedAt: string;
  permissionStatus: DevicePermissionStatus;
  batteryPct: number | null;
  isCharging: boolean | null;
  lastLat: number | null;
  lastLng: number | null;
  lastAccuracyM: number | null;
  lastSpeedMps: number | null;
  lastHeadingDeg: number | null;
  lastReportedAt: string | null;
  status: 'active' | 'revoked';
  signalState: DeviceSignalState;
  revokedAt: string | null;
  createdAt: string;
}

export interface DevicePermissionRecord {
  id: number;
  deviceId: number;
  permissionType: string;
  granted: boolean;
  consentText: string;
  recordedAt: string;
}

export interface DeviceLocationRecord {
  id: number;
  deviceId: number;
  lat: number;
  lng: number;
  accuracyM: number | null;
  altitudeM: number | null;
  speedMps: number | null;
  headingDeg: number | null;
  batteryPct: number | null;
  source: string;
  recordedAt: string;
}

export interface GeofenceZoneRecord {
  id: number;
  organizationId: number;
  ownerUserId: number;
  name: string;
  description: string;
  zoneType: 'circle' | 'polygon';
  centerLat: number;
  centerLng: number;
  radiusM: number | null;
  geometryJson: string | null;
  color: string;
  alertOnEnter: boolean;
  alertOnExit: boolean;
  isActive: boolean;
  devicesInsideCount?: number;
  createdAt: string;
}

export interface GeofenceEventRecord {
  id: number;
  zoneId: number;
  zoneName?: string;
  deviceId: number;
  deviceName?: string;
  deviceUid?: string;
  eventType: 'enter' | 'exit';
  lat: number;
  lng: number;
  distanceM: number | null;
  triggeredAt: string;
}

export interface SecurityAlertRecord {
  id: number;
  deviceId: number | null;
  deviceName?: string | null;
  zoneId: number | null;
  zoneName?: string | null;
  alertType: string;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  message: string;
  acknowledged: boolean;
  acknowledgedAt: string | null;
  workflowStatus?: 'open' | 'snoozed' | 'resolved';
  snoozedUntil?: string | null;
  resolutionNote?: string;
  createdAt: string;
}

export interface PlatformOverview {
  totalDevices: number;
  activeDevices: number;
  liveDevices: number;
  delayedDevices: number;
  offlineDevices: number;
  noSignalDevices: number;
  revokedDevices: number;
  activeZones: number;
  unacknowledgedAlerts: number;
  geofenceEvents24h: number;
  locationReports24h: number;
  postgisEnabled: boolean;
  databaseConnected: boolean;
  wsConnectedClients: number;
  recentUpdates: Array<{
    deviceId: number;
    deviceName: string;
    category: DeviceCategory;
    lat: number;
    lng: number;
    accuracyM: number | null;
    batteryPct: number | null;
    signalState: DeviceSignalState;
    recordedAt: string;
  }>;
  recentAlerts: SecurityAlertRecord[];
}

export interface PlatformAnalytics {
  hourlyReports: Array<{ hour: string; reports: number }>;
  categoryBreakdown: Array<{ category: string; count: number }>;
  geofenceActivity: Array<{ day: string; enter: number; exit: number }>;
  zoneOccupancy: Array<{ zoneId: number; zoneName: string; devicesInside: number; radiusM: number | null }>;
  summary: {
    totalReports7d: number;
    totalGeofenceEvents7d: number;
    averageAccuracyM: number | null;
    reportingDevices24h: number;
  };
}

export interface AlertRulesRecord {
  id: number;
  ownerUserId: number;
  organizationId: number;
  lowBatteryEnabled: boolean;
  lowBatteryPct: number;
  offlineEnabled: boolean;
  offlineMinutes: number;
  speedEnabled: boolean;
  maxSpeedMps: number;
  webhookEnabled: boolean;
  webhookUrl: string | null;
  updatedAt: string;
}

