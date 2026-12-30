import { authFetch } from './firebase.ts';
import type {
  AdminAuditLogRecord,
  AdminUserSummary,
  ApiUsageMetric,
  ComputedRoute,
  CustomMarker,
  DeviceBeaconSession,
  DeviceBeaconState,
  ElevationProfileResponse,
  IssPosition,
  LocationHistoryPoint,
  LocationShare,
  LocationWeather,
  ProviderStatus,
  RadarResponse,
  SavedRoute,
  SearchResult,
  SecurityEventRecord,
  SecurityOverview,
  SharedUserPosition,
  StreetImageryResponse,
  TravelMode,
  UserProfile,
  UserRole,
  UserSessionRecord,
} from '../types/geo.ts';
import { parseCoordinatesInput } from '../utils/geoMath.ts';

export async function fetchProviderStatus(): Promise<ProviderStatus> {
  const resp = await fetch('/api/provider-status');
  if (!resp.ok) return { mapillaryConfigured: false, trafficConfigured: false };
  return resp.json();
}

export async function searchLocations(
  query: string,
  biasLat?: number,
  biasLng?: number,
): Promise<SearchResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const parsedCoord = parseCoordinatesInput(trimmed);
  if (parsedCoord) {
    return [
      {
        id: `coord-${parsedCoord.lat}-${parsedCoord.lng}`,
        name: `${Math.abs(parsedCoord.lat).toFixed(4)}° ${parsedCoord.lat >= 0 ? 'N' : 'S'}, ${Math.abs(parsedCoord.lng).toFixed(4)}° ${parsedCoord.lng >= 0 ? 'E' : 'W'}`,
        displayName: 'Direct Geographic Coordinates',
        category: 'coordinates',
        type: 'point',
        lat: parsedCoord.lat,
        lng: parsedCoord.lng,
        source: 'coordinates',
      },
    ];
  }

  if (trimmed.length < 2) return [];
  const params = new URLSearchParams({ q: trimmed });
  if (typeof biasLat === 'number' && typeof biasLng === 'number') {
    params.set('lat', String(biasLat));
    params.set('lng', String(biasLng));
  }
  const resp = await fetch(`/api/search?${params.toString()}`);
  if (!resp.ok) throw new Error('Search service unavailable.');
  const data = (await resp.json()) as { results?: SearchResult[] };
  return data.results ?? [];
}

export async function reverseGeocode(
  lat: number,
  lng: number,
): Promise<{
  name: string;
  displayName: string;
  category: string;
  type: string;
  country?: string;
  city?: string;
} | null> {
  const resp = await fetch(`/api/reverse?lat=${lat}&lng=${lng}`);
  if (!resp.ok) return null;
  return resp.json();
}

export async function fetchNearbyPois(
  category: string,
  bounds: { south: number; west: number; north: number; east: number },
): Promise<SearchResult[]> {
  const params = new URLSearchParams({
    category,
    south: String(bounds.south),
    west: String(bounds.west),
    north: String(bounds.north),
    east: String(bounds.east),
  });
  const resp = await fetch(`/api/nearby?${params.toString()}`);
  if (!resp.ok) throw new Error('Nearby search unavailable.');
  const data = (await resp.json()) as { results?: SearchResult[] };
  return data.results ?? [];
}

export async function fetchElevation(lat: number, lng: number): Promise<number | null> {
  try {
    const resp = await fetch(`/api/elevation?lat=${lat}&lng=${lng}`);
    if (!resp.ok) return null;
    const data = (await resp.json()) as { elevationM?: number | null };
    return typeof data.elevationM === 'number' ? data.elevationM : null;
  } catch {
    return null;
  }
}

export async function fetchWeather(lat: number, lng: number): Promise<LocationWeather | null> {
  try {
    const resp = await fetch(`/api/weather?lat=${lat}&lng=${lng}`);
    if (!resp.ok) return null;
    return (await resp.json()) as LocationWeather;
  } catch {
    return null;
  }
}

export async function fetchElevationProfile(
  points: number[][],
): Promise<ElevationProfileResponse | null> {
  try {
    const resp = await fetch('/api/elevation-profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ points }),
    });
    if (!resp.ok) return null;
    return (await resp.json()) as ElevationProfileResponse;
  } catch {
    return null;
  }
}

export async function fetchRadarFrames(): Promise<RadarResponse> {
  try {
    const resp = await fetch('/api/radar');
    if (!resp.ok) return { available: false, generated: null, frames: [] };
    return (await resp.json()) as RadarResponse;
  } catch {
    return { available: false, generated: null, frames: [] };
  }
}

export async function fetchIssPosition(): Promise<IssPosition | null> {
  try {
    const resp = await fetch('/api/iss');
    if (!resp.ok) return null;
    return (await resp.json()) as IssPosition;
  } catch {
    return null;
  }
}

export async function createDeviceBeacon(label?: string): Promise<DeviceBeaconSession> {
  const resp = await fetch('/api/beacon', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ label: label || 'Mobile Device' }),
  });
  if (!resp.ok) throw new Error('Unable to create device pairing session.');
  return (await resp.json()) as DeviceBeaconSession;
}

export async function updateDeviceBeacon(
  id: string,
  payload: {
    writeKey: string;
    lat: number;
    lng: number;
    accuracyM?: number | null;
    speedMps?: number | null;
    headingDeg?: number | null;
    label?: string;
  },
): Promise<{ ok: boolean; error?: string }> {
  const resp = await fetch(`/api/beacon/${encodeURIComponent(id)}/update`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!resp.ok) {
    const data = (await resp.json().catch(() => ({}))) as { error?: string };
    return { ok: false, error: data.error || 'Beacon session inactive.' };
  }
  return { ok: true };
}

export async function pollDeviceBeacon(
  id: string,
  readKey: string,
): Promise<DeviceBeaconState | null> {
  try {
    const resp = await fetch(
      `/api/beacon/${encodeURIComponent(id)}?readKey=${encodeURIComponent(readKey)}`,
    );
    if (!resp.ok) return null;
    return (await resp.json()) as DeviceBeaconState;
  } catch {
    return null;
  }
}

export async function revokeDeviceBeacon(id: string, key: string): Promise<void> {
  await fetch(
    `/api/beacon/${encodeURIComponent(id)}?key=${encodeURIComponent(key)}`,
    { method: 'DELETE' },
  ).catch(() => {});
}

export async function computeRoutes(
  mode: TravelMode,
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
  waypoints: Array<{ lat: number; lng: number }> = [],
): Promise<{ routes: ComputedRoute[]; provider?: string; error?: string }> {
  const params = new URLSearchParams({
    mode,
    fromLat: String(from.lat),
    fromLng: String(from.lng),
    toLat: String(to.lat),
    toLng: String(to.lng),
  });
  if (waypoints.length > 0) {
    params.set(
      'waypoints',
      waypoints.map((w) => `${w.lng},${w.lat}`).join(';'),
    );
  }
  const resp = await fetch(`/api/route?${params.toString()}`);
  const data = (await resp.json()) as {
    routes?: ComputedRoute[];
    provider?: string;
    error?: string;
  };
  return {
    routes: data.routes ?? [],
    provider: data.provider,
    error: data.error,
  };
}

export async function fetchStreetImagery(
  lat: number,
  lng: number,
  radius = 5000,
): Promise<StreetImageryResponse> {
  const resp = await fetch(`/api/street-imagery?lat=${lat}&lng=${lng}&radius=${radius}`);
  if (!resp.ok) {
    return {
      available: false,
      providerUsed: 'none',
      mapillaryConfigured: false,
      radiusM: radius,
      note: 'Unable to reach street-level imagery service.',
      items: [],
    };
  }
  return resp.json();
}

export async function fetchSharedByToken(token: string): Promise<SharedUserPosition | null> {
  const resp = await fetch(`/api/shares/token/${encodeURIComponent(token)}`);
  if (!resp.ok) return null;
  const data = (await resp.json()) as { shared?: SharedUserPosition };
  return data.shared ?? null;
}

// ---------------------------------------------------------------------------
// Authenticated Persistence Endpoints (Cloud SQL PostgreSQL)
// ---------------------------------------------------------------------------
export async function fetchMyProfile(): Promise<UserProfile> {
  const resp = await authFetch('/api/me');
  if (!resp.ok) throw new Error('Failed to load profile.');
  const data = (await resp.json()) as { user: UserProfile };
  return data.user;
}

export async function fetchMarkers(): Promise<CustomMarker[]> {
  const resp = await authFetch('/api/markers');
  if (!resp.ok) throw new Error('Failed to load markers.');
  const data = (await resp.json()) as { markers: CustomMarker[] };
  return data.markers ?? [];
}

export async function createMarker(payload: {
  title: string;
  description?: string;
  category: string;
  lat: number;
  lng: number;
  elevationM?: number | null;
  color?: string;
}): Promise<CustomMarker> {
  const resp = await authFetch('/api/markers', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (!resp.ok) throw new Error('Failed to save marker.');
  const data = (await resp.json()) as { marker: CustomMarker };
  return data.marker;
}

export async function deleteMarker(id: number): Promise<void> {
  const resp = await authFetch(`/api/markers/${id}`, { method: 'DELETE' });
  if (!resp.ok) throw new Error('Failed to delete marker.');
}

export async function fetchSavedRoutes(): Promise<SavedRoute[]> {
  const resp = await authFetch('/api/saved-routes');
  if (!resp.ok) throw new Error('Failed to load saved routes.');
  const data = (await resp.json()) as { routes: SavedRoute[] };
  return data.routes ?? [];
}

export async function saveRouteToDb(payload: {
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
}): Promise<SavedRoute> {
  const resp = await authFetch('/api/saved-routes', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (!resp.ok) throw new Error('Failed to save route.');
  const data = (await resp.json()) as { route: SavedRoute };
  return data.route;
}

export async function deleteSavedRoute(id: number): Promise<void> {
  const resp = await authFetch(`/api/saved-routes/${id}`, { method: 'DELETE' });
  if (!resp.ok) throw new Error('Failed to delete route.');
}

export async function pushLiveLocation(payload: {
  lat: number;
  lng: number;
  accuracyM?: number | null;
  heading?: number | null;
  speedMps?: number | null;
}): Promise<void> {
  await authFetch('/api/location/update', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateSharingSettings(
  sharingEnabled: boolean,
  shareLabel?: string | null,
): Promise<UserProfile> {
  const resp = await authFetch('/api/location/sharing', {
    method: 'PUT',
    body: JSON.stringify({ sharingEnabled, shareLabel }),
  });
  if (!resp.ok) throw new Error('Failed to update sharing settings.');
  const data = (await resp.json()) as { user: UserProfile };
  return data.user;
}

export async function fetchLocationHistory(): Promise<LocationHistoryPoint[]> {
  const resp = await authFetch('/api/location/history');
  if (!resp.ok) throw new Error('Failed to load location history.');
  const data = (await resp.json()) as { history: LocationHistoryPoint[] };
  return data.history ?? [];
}

export async function pushHistoryPoints(
  points: Array<{
    sessionId: string;
    lat: number;
    lng: number;
    accuracyM?: number | null;
    altitudeM?: number | null;
    speedMps?: number | null;
    headingDeg?: number | null;
  }>,
): Promise<void> {
  const resp = await authFetch('/api/location/history', {
    method: 'POST',
    body: JSON.stringify({ points }),
  });
  if (!resp.ok) throw new Error('Failed to save history points.');
}

export async function wipeLocationHistory(): Promise<void> {
  const resp = await authFetch('/api/location/history', { method: 'DELETE' });
  if (!resp.ok) throw new Error('Failed to clear location history.');
}

export async function fetchMyShares(): Promise<LocationShare[]> {
  const resp = await authFetch('/api/shares');
  if (!resp.ok) throw new Error('Failed to load shares.');
  const data = (await resp.json()) as { shares: LocationShare[] };
  return data.shares ?? [];
}

export async function authorizeShareEmail(
  authorizedEmail: string,
  expiresInHours = 24,
): Promise<LocationShare> {
  const resp = await authFetch('/api/shares', {
    method: 'POST',
    body: JSON.stringify({ authorizedEmail, expiresInHours }),
  });
  if (!resp.ok) throw new Error('Failed to create share authorization.');
  const data = (await resp.json()) as { share: LocationShare };
  return data.share;
}

export async function revokeShare(id: number): Promise<void> {
  const resp = await authFetch(`/api/shares/${id}`, { method: 'DELETE' });
  if (!resp.ok) throw new Error('Failed to revoke share.');
}

export async function fetchSharedWithMe(): Promise<SharedUserPosition[]> {
  const resp = await authFetch('/api/shares/with-me');
  if (!resp.ok) throw new Error('Failed to load shared locations.');
  const data = (await resp.json()) as { sharedUsers: SharedUserPosition[] };
  return data.sharedUsers ?? [];
}

// ---------------------------------------------------------------------------
// Security Center & Admin Security Dashboard Endpoints
// ---------------------------------------------------------------------------
export async function fetchSecurityOverview(): Promise<SecurityOverview> {
  const resp = await authFetch('/api/security/overview');
  if (!resp.ok) throw new Error('Failed to load security overview.');
  const data = (await resp.json()) as { overview: SecurityOverview };
  return data.overview;
}

export async function fetchUserSessions(): Promise<UserSessionRecord[]> {
  const resp = await authFetch('/api/security/sessions');
  if (!resp.ok) throw new Error('Failed to load active sessions.');
  const data = (await resp.json()) as { sessions: UserSessionRecord[] };
  return data.sessions ?? [];
}

export async function revokeSessionById(sessionId: number): Promise<void> {
  const resp = await authFetch(`/api/security/sessions/${sessionId}/revoke`, { method: 'POST' });
  if (!resp.ok) throw new Error('Failed to revoke session.');
}

export async function revokeAllOtherUserSessions(): Promise<number> {
  const resp = await authFetch('/api/security/sessions/revoke-others', { method: 'POST' });
  if (!resp.ok) throw new Error('Failed to sign out other sessions.');
  const data = (await resp.json()) as { revokedCount: number };
  return data.revokedCount ?? 0;
}

export async function secureServerLogout(): Promise<void> {
  await authFetch('/api/security/logout', { method: 'POST' }).catch(() => {});
}

export async function fetchMySecurityEvents(): Promise<SecurityEventRecord[]> {
  const resp = await authFetch('/api/security/events');
  if (!resp.ok) throw new Error('Failed to load security activity.');
  const data = (await resp.json()) as { events: SecurityEventRecord[] };
  return data.events ?? [];
}

export async function recordClientSecurityMilestone(
  type: 'password_reset_requested' | 'email_verification_sent' | 'mfa_enrollment_started',
): Promise<void> {
  await authFetch('/api/security/events/client', {
    method: 'POST',
    body: JSON.stringify({ type }),
  }).catch(() => {});
}

export async function fetchAdminUsers(): Promise<AdminUserSummary[]> {
  const resp = await authFetch('/api/admin/users');
  if (!resp.ok) throw new Error('Admin access required.');
  const data = (await resp.json()) as { users: AdminUserSummary[] };
  return data.users ?? [];
}

export async function adminUpdateUser(
  userId: number,
  patch: { role?: UserRole; accountStatus?: 'active' | 'suspended'; reason?: string },
): Promise<AdminUserSummary> {
  const resp = await authFetch(`/api/admin/users/${userId}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to update user.');
  }
  const data = (await resp.json()) as { user: AdminUserSummary };
  return data.user;
}

export async function fetchAdminSecurityEvents(): Promise<SecurityEventRecord[]> {
  const resp = await authFetch('/api/admin/events');
  if (!resp.ok) throw new Error('Failed to load security events.');
  const data = (await resp.json()) as { events: SecurityEventRecord[] };
  return data.events ?? [];
}

export async function fetchAdminAuditLogs(): Promise<AdminAuditLogRecord[]> {
  const resp = await authFetch('/api/admin/audit-logs');
  if (!resp.ok) throw new Error('Failed to load audit logs.');
  const data = (await resp.json()) as { logs: AdminAuditLogRecord[] };
  return data.logs ?? [];
}

export async function fetchAdminApiUsage(): Promise<ApiUsageMetric[]> {
  const resp = await authFetch('/api/admin/api-usage');
  if (!resp.ok) throw new Error('Failed to load API usage.');
  const data = (await resp.json()) as { metrics: ApiUsageMetric[] };
  return data.metrics ?? [];
}
