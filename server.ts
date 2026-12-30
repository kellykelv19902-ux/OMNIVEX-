import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import { adminAuth } from './src/lib/firebase-admin.ts';
import { requireAdmin, requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import { attachWebSocketHub, broadcastToUser, getConnectedWsCount } from './src/realtime/wsHub.ts';
import {
  acknowledgeAlert,
  acknowledgeAllAlerts,
  authenticateDeviceToken,
  checkPostgisStatus,
  createDevicePairingCode,
  createDeviceShareLink,
  createGeofenceZone,
  deleteGeofenceZone,
  deleteRegisteredDevice,
  deleteUserAccountAndData,
  dispatchAlertWebhook,
  evaluateOfflineDeviceAlerts,
  generateActivityReport,
  getOrCreateAlertRules,
  getOrCreateDefaultOrg,
  getPlatformAnalytics,
  getPlatformOverview,
  ingestDeviceLocation,
  listAlertsForUser,
  listDeviceHistory,
  listDevicePermissions,
  listDeviceShareLinks,
  listDevicesForUser,
  listDevicesInsideZone,
  listGeofenceEventsForUser,
  listGeofenceZonesForUser,
  purgeExpiredLocations,
  redeemDevicePairingCode,
  registerAuthorizedDevice,
  resolvePublicDeviceShareLink,
  revokeDeviceShareLink,
  revokeRegisteredDevice,
  rotateDeviceToken,
  setDeviceSharingEnabled,
  updateAlertRules,
  updateAlertWorkflow,
  updateDeviceMetadata,
  updateGeofenceZone,
  updateOrganizationSettings,
  validateSafeWebhookUrl,
} from './src/db/platformRepository.ts';
import {
  apiMetricsMiddleware,
  createRateLimiter,
  drainPendingApiMetrics,
  getClientIp,
  maskEmail,
  maskIp,
  originGuard,
  securityHeaders,
} from './src/middleware/security.ts';
import {
  clearLocationHistory,
  createLocationShare,
  createMarkerForUser,
  createSavedRoute,
  deleteMarkerForUser,
  deleteSavedRoute,
  getSecurityOverviewForUser,
  getSharedLocationByToken,
  listAdminAuditLogs,
  listAllUsersForAdmin,
  listApiUsageMetrics,
  listLocationHistory,
  listMarkersForUser,
  listMyShares,
  listRecentSecurityEvents,
  listSavedRoutes,
  listSecurityEventsForUser,
  listSharedWithMe,
  listUserSessions,
  logAdminAudit,
  logSecurityEvent,
  recordApiUsageBatch,
  recordLocationHistoryPoints,
  revokeAllOtherSessions,
  revokeAllUserSessions,
  revokeLocationShare,
  revokeUserSession,
  setUserSharingState,
  updateUserLocation,
  updateUserRoleAndStatus,
} from './src/db/repository.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env['PORT'] || 3000);
const USER_AGENT = `OMNIVEX/1.0 (${process.env['NOMINATIM_CONTACT'] || 'contact@omnivex.app'})`;

app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(securityHeaders);
app.use(originGuard);
app.use(apiMetricsMiddleware);
app.use(express.json({ limit: '512kb' }));

// Clean JSON 400 response for malformed JSON bodies (prevents stack trace leaks)
app.use((err: Error & { status?: number }, _req: Request, res: Response, next: NextFunction) => {
  if (err && err.status === 400 && err instanceof SyntaxError) {
    res.status(400).json({ error: 'Malformed JSON request body.' });
    return;
  }
  next(err);
});

// Rate limiters protecting public proxies, beacon sessions, and auth/security endpoints
const logRateLimit = (scope: string) => (req: Request) => {
  void logSecurityEvent({
    eventType: 'rate_limited',
    severity: 'warning',
    summary: `Rate limit triggered on ${scope} endpoint (${req.method} ${req.path}).`,
    actorLabel: 'client',
    ipMasked: maskIp(getClientIp(req)),
  });
};

const publicGeoLimiter = createRateLimiter({
  name: 'geo-proxy',
  windowMs: 60_000,
  maxRequests: 90,
  onLimit: logRateLimit('geo-proxy'),
});
const beaconCreateLimiter = createRateLimiter({
  name: 'beacon-create',
  windowMs: 15 * 60_000,
  maxRequests: 10,
  onLimit: logRateLimit('beacon-create'),
});
const beaconUpdateLimiter = createRateLimiter({
  name: 'beacon-update',
  windowMs: 60_000,
  maxRequests: 60,
});
const securityApiLimiter = createRateLimiter({
  name: 'security-api',
  windowMs: 60_000,
  maxRequests: 40,
  onLimit: logRateLimit('security-api'),
});
const authWorkspaceLimiter = createRateLimiter({
  name: 'workspace-api',
  windowMs: 60_000,
  maxRequests: 120,
});

app.use('/api/search', publicGeoLimiter);
app.use('/api/reverse', publicGeoLimiter);
app.use('/api/nearby', publicGeoLimiter);
app.use('/api/route', publicGeoLimiter);
app.use('/api/street-imagery', publicGeoLimiter);
app.use('/api/elevation', publicGeoLimiter);
app.use('/api/elevation-profile', publicGeoLimiter);
app.use('/api/weather', publicGeoLimiter);

// Periodically flush aggregated API usage counts (no PII) to PostgreSQL
const metricsTimer = setInterval(() => {
  const batch = drainPendingApiMetrics();
  if (batch.length > 0) void recordApiUsageBatch(batch);
}, 60_000);
metricsTimer.unref?.();

// Simple in-memory TTL cache for read-only public geospatial lookups
const geoCache = new Map<string, { expiresAt: number; data: unknown }>();
function getCached<T>(key: string): T | null {
  const hit = geoCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    geoCache.delete(key);
    return null;
  }
  return hit.data as T;
}
function setCached(key: string, data: unknown, ttlMs = 60_000) {
  if (geoCache.size > 300) {
    const firstKey = geoCache.keys().next().value;
    if (firstKey) geoCache.delete(firstKey);
  }
  geoCache.set(key, { expiresAt: Date.now() + ttlMs, data });
}

function clampLat(v: number): boolean {
  return Number.isFinite(v) && v >= -90 && v <= 90;
}
function clampLng(v: number): boolean {
  return Number.isFinite(v) && v >= -180 && v <= 180;
}

// ---------------------------------------------------------------------------
// Public Provider Status (safe booleans only — zero secrets)
// ---------------------------------------------------------------------------
function resolveTrafficTileTemplate(): string | null {
  const raw = (process.env['TRAFFIC_TILE_URL'] || process.env['VITE_TRAFFIC_TILE_URL'] || '').trim();
  if (!raw || !raw.startsWith('https://')) return null;
  if (!raw.includes('{z}') || !raw.includes('{x}') || !raw.includes('{y}')) return null;
  return raw;
}

app.get('/api/provider-status', (_req: Request, res: Response) => {
  res.json({
    mapillaryConfigured: Boolean(process.env['MAPILLARY_ACCESS_TOKEN']?.trim()),
    trafficConfigured: Boolean(resolveTrafficTileTemplate()),
  });
});

// Server-side proxy for commercial traffic flow tiles (keeps provider API keys off the client)
app.get('/api/traffic-tiles/:z/:x/:y', publicGeoLimiter, async (req: Request, res: Response) => {
  const template = resolveTrafficTileTemplate();
  if (!template) {
    res.status(204).end();
    return;
  }
  const z = Number(req.params['z']);
  const x = Number(req.params['x']);
  const y = Number(String(req.params['y'] || '').replace(/\.png$/i, ''));
  if (
    !Number.isInteger(z) ||
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    z < 0 ||
    z > 22
  ) {
    res.status(400).json({ error: 'Invalid tile coordinates.' });
    return;
  }
  const maxIndex = 2 ** z;
  if (x < 0 || x >= maxIndex || y < 0 || y >= maxIndex) {
    res.status(400).json({ error: 'Tile coordinates out of range.' });
    return;
  }
  const upstreamUrl = template
    .replace('{z}', String(z))
    .replace('{x}', String(x))
    .replace('{y}', String(y));
  try {
    const parsed = new URL(upstreamUrl);
    if (parsed.protocol !== 'https:') {
      res.status(204).end();
      return;
    }
    const upstream = await fetch(parsed.toString(), {
      signal: AbortSignal.timeout(6000),
    });
    if (!upstream.ok) {
      res.status(204).end();
      return;
    }
    const contentType = upstream.headers.get('content-type') || 'image/png';
    if (!contentType.startsWith('image/')) {
      res.status(204).end();
      return;
    }
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=120');
    res.send(buf);
  } catch {
    res.status(204).end();
  }
});

// ---------------------------------------------------------------------------
// Global Geocoding & Search Proxy (Photon + Nominatim)
// ---------------------------------------------------------------------------
app.get('/api/search', async (req: Request, res: Response) => {
  const q = String(req.query['q'] ?? '').trim();
  if (q.length < 2) {
    res.json({ results: [] });
    return;
  }

  const latParam = req.query['lat'] !== undefined ? Number(req.query['lat']) : NaN;
  const lngParam = req.query['lng'] !== undefined ? Number(req.query['lng']) : NaN;
  const hasBias = clampLat(latParam) && clampLng(lngParam);

  const cacheKey = `search:${q.toLowerCase()}:${hasBias ? `${latParam.toFixed(1)},${lngParam.toFixed(1)}` : 'global'}`;
  const cached = getCached<unknown>(cacheKey);
  if (cached) {
    res.json(cached);
    return;
  }

  try {
    // Primary: Photon (fast, autocomplete-friendly, OSM-based)
    const photonUrl = new URL('https://photon.komoot.io/api/');
    photonUrl.searchParams.set('q', q);
    photonUrl.searchParams.set('limit', '8');
    if (hasBias) {
      photonUrl.searchParams.set('lat', String(latParam));
      photonUrl.searchParams.set('lon', String(lngParam));
    }

    const pResp = await fetch(photonUrl.toString(), {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(6000),
    });

    let results: Array<Record<string, unknown>> = [];

    if (pResp.ok) {
      const pData = (await pResp.json()) as {
        features?: Array<{
          geometry: { coordinates: [number, number] };
          properties: Record<string, string | number | undefined>;
        }>;
      };
      const seen = new Set<string>();
      results = [];
      for (const [idx, f] of (pData.features ?? []).entries()) {
        const props = f.properties ?? {};
        const name = String(props['name'] || props['street'] || props['city'] || q);
        const parts = [props['street'], props['city'], props['state'], props['country']]
          .filter(Boolean)
          .map(String);
        const displayName = parts.length > 0 ? `${name}, ${parts.filter((p) => p !== name).join(', ')}` : name;
        const ext = props['extent'] as unknown as number[] | undefined;
        const baseId = `photon-${props['osm_type'] ?? ''}${props['osm_id'] ?? idx}-${f.geometry.coordinates.join(',')}`;
        if (seen.has(baseId)) continue;
        seen.add(baseId);
        results.push({
          id: baseId,
          name,
          displayName: displayName.replace(/,\s*$/, ''),
          category: String(props['osm_key'] || 'place'),
          type: String(props['osm_value'] || props['type'] || 'location'),
          lat: f.geometry.coordinates[1],
          lng: f.geometry.coordinates[0],
          country: props['country'] ? String(props['country']) : undefined,
          city: props['city'] ? String(props['city']) : undefined,
          boundingBox: Array.isArray(ext) && ext.length === 4 ? ext : undefined,
          source: 'photon',
        });
      }
    }

    // Fallback: Nominatim when Photon returns nothing
    if (results.length === 0) {
      const nomUrl = new URL('https://nominatim.openstreetmap.org/search');
      nomUrl.searchParams.set('q', q);
      nomUrl.searchParams.set('format', 'jsonv2');
      nomUrl.searchParams.set('limit', '8');
      nomUrl.searchParams.set('addressdetails', '1');

      const nResp = await fetch(nomUrl.toString(), {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(6000),
      });
      if (nResp.ok) {
        const nData = (await nResp.json()) as Array<{
          place_id: number;
          name?: string;
          display_name: string;
          category?: string;
          type?: string;
          lat: string;
          lon: string;
          boundingbox?: [string, string, string, string];
          address?: { country?: string; city?: string; town?: string; state?: string };
        }>;
        results = nData.map((item) => ({
          id: `nom-${item.place_id}`,
          name: item.name || item.display_name.split(',')[0],
          displayName: item.display_name,
          category: item.category || 'place',
          type: item.type || 'location',
          lat: Number(item.lat),
          lng: Number(item.lon),
          country: item.address?.country,
          city: item.address?.city || item.address?.town || item.address?.state,
          boundingBox: item.boundingbox
            ? [
                Number(item.boundingbox[2]),
                Number(item.boundingbox[0]),
                Number(item.boundingbox[3]),
                Number(item.boundingbox[1]),
              ]
            : undefined,
          source: 'nominatim',
        }));
      }
    }

    const payload = { results };
    setCached(cacheKey, payload, 120_000);
    res.json(payload);
  } catch (error) {
    console.error('Search proxy error:', error);
    res.status(502).json({ error: 'Unable to reach geocoding service right now.' });
  }
});

// ---------------------------------------------------------------------------
// Reverse Geocoding Proxy
// ---------------------------------------------------------------------------
app.get('/api/reverse', async (req: Request, res: Response) => {
  const lat = Number(req.query['lat']);
  const lng = Number(req.query['lng']);
  if (!clampLat(lat) || !clampLng(lng)) {
    res.status(400).json({ error: 'Invalid coordinates.' });
    return;
  }

  const cacheKey = `rev:${lat.toFixed(4)},${lng.toFixed(4)}`;
  const cached = getCached<unknown>(cacheKey);
  if (cached) {
    res.json(cached);
    return;
  }

  try {
    const url = new URL('https://nominatim.openstreetmap.org/reverse');
    url.searchParams.set('lat', String(lat));
    url.searchParams.set('lon', String(lng));
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('zoom', '18');
    url.searchParams.set('addressdetails', '1');

    const resp = await fetch(url.toString(), {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(6000),
    });
    if (!resp.ok) {
      res.status(502).json({ error: 'Reverse geocoding unavailable.' });
      return;
    }
    const data = (await resp.json()) as {
      name?: string;
      display_name?: string;
      category?: string;
      type?: string;
      address?: Record<string, string>;
    };
    const payload = {
      name: data.name || data.display_name?.split(',')[0] || 'Selected Location',
      displayName: data.display_name || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
      category: data.category || 'place',
      type: data.type || 'location',
      country: data.address?.['country'],
      city:
        data.address?.['city'] ||
        data.address?.['town'] ||
        data.address?.['state'] ||
        data.address?.['county'],
    };
    setCached(cacheKey, payload, 300_000);
    res.json(payload);
  } catch (error) {
    console.error('Reverse geocoding error:', error);
    res.status(502).json({ error: 'Reverse geocoding unavailable.' });
  }
});

// ---------------------------------------------------------------------------
// Nearby POI Search inside current viewport (Nominatim bounded)
// ---------------------------------------------------------------------------
const CATEGORY_QUERY_MAP = new Map<string, string>([
  ['restaurants', 'restaurant'],
  ['hospitals', 'hospital'],
  ['schools', 'school'],
  ['airports', 'airport'],
  ['landmarks', 'attraction'],
  ['hotels', 'hotel'],
]);

app.get('/api/nearby', async (req: Request, res: Response) => {
  const categoryKey = String(req.query['category'] ?? '').toLowerCase();
  const q = CATEGORY_QUERY_MAP.get(categoryKey);
  if (!q) {
    res.status(400).json({ error: 'Unsupported POI category.' });
    return;
  }

  const south = Number(req.query['south']);
  const west = Number(req.query['west']);
  const north = Number(req.query['north']);
  const east = Number(req.query['east']);
  if (!clampLat(south) || !clampLat(north) || !clampLng(west) || !clampLng(east)) {
    res.status(400).json({ error: 'Invalid viewport bounds.' });
    return;
  }

  const cacheKey = `nearby:${categoryKey}:${south.toFixed(2)},${west.toFixed(2)},${north.toFixed(2)},${east.toFixed(2)}`;
  const cached = getCached<unknown>(cacheKey);
  if (cached) {
    res.json(cached);
    return;
  }

  try {
    const url = new URL('https://nominatim.openstreetmap.org/search');
    url.searchParams.set('q', q);
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('limit', '15');
    url.searchParams.set('viewbox', `${west},${north},${east},${south}`);
    url.searchParams.set('bounded', '1');
    url.searchParams.set('addressdetails', '1');

    const resp = await fetch(url.toString(), {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(7000),
    });
    if (!resp.ok) {
      res.status(502).json({ error: 'Nearby search unavailable.' });
      return;
    }
    const items = (await resp.json()) as Array<{
      place_id: number;
      name?: string;
      display_name: string;
      category?: string;
      type?: string;
      lat: string;
      lon: string;
    }>;
    const payload = {
      results: items.map((item) => ({
        id: `poi-${item.place_id}`,
        name: item.name || item.display_name.split(',')[0],
        displayName: item.display_name,
        category: categoryKey,
        type: item.type || q,
        lat: Number(item.lat),
        lng: Number(item.lon),
        source: 'nominatim',
      })),
    };
    setCached(cacheKey, payload, 120_000);
    res.json(payload);
  } catch (error) {
    console.error('Nearby search error:', error);
    res.status(502).json({ error: 'Nearby search unavailable.' });
  }
});

// ---------------------------------------------------------------------------
// Real Elevation API Proxy (Open-Meteo Elevation — free, CORS-free server-side)
// ---------------------------------------------------------------------------
app.get('/api/elevation', async (req: Request, res: Response) => {
  const lat = Number(req.query['lat']);
  const lng = Number(req.query['lng']);
  if (!clampLat(lat) || !clampLng(lng)) {
    res.status(400).json({ error: 'Invalid coordinates.' });
    return;
  }
  const cacheKey = `elev:${lat.toFixed(3)},${lng.toFixed(3)}`;
  const cached = getCached<unknown>(cacheKey);
  if (cached) {
    res.json(cached);
    return;
  }

  try {
    const resp = await fetch(
      `https://api.open-meteo.com/v1/elevation?latitude=${lat}&longitude=${lng}`,
      { signal: AbortSignal.timeout(5000) },
    );
    if (!resp.ok) {
      res.status(502).json({ error: 'Elevation service unavailable.' });
      return;
    }
    const data = (await resp.json()) as { elevation?: number[] };
    const elevationM = typeof data.elevation?.[0] === 'number' ? data.elevation[0] : null;
    const payload = { elevationM };
    setCached(cacheKey, payload, 600_000);
    res.json(payload);
  } catch (error) {
    console.error('Elevation proxy error:', error);
    res.status(502).json({ error: 'Elevation service unavailable.' });
  }
});

// Batch route elevation profile proxy (Open-Meteo Elevation — up to 60 samples)
app.post('/api/elevation-profile', async (req: Request, res: Response) => {
  const schema = z.object({
    points: z.array(z.tuple([z.number(), z.number()])).min(2).max(2000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide at least 2 valid [lng, lat] points.' });
    return;
  }

  const rawPts = parsed.data.points.filter(([lng, lat]) => clampLat(lat) && clampLng(lng));
  if (rawPts.length < 2) {
    res.status(400).json({ error: 'Insufficient valid coordinates.' });
    return;
  }

  // Downsample up to 60 evenly spaced points along the polyline
  const maxSamples = 60;
  const sampled: Array<{ lng: number; lat: number; distanceM: number }> = [];
  const cumDist: number[] = [0];
  for (let i = 1; i < rawPts.length; i++) {
    cumDist.push(
      cumDist[i - 1] + approxDistanceM(rawPts[i - 1][1], rawPts[i - 1][0], rawPts[i][1], rawPts[i][0]),
    );
  }
  const totalDist = cumDist[cumDist.length - 1];
  const sampleCount = Math.min(maxSamples, Math.max(2, rawPts.length));

  if (rawPts.length <= maxSamples) {
    for (let i = 0; i < rawPts.length; i++) {
      sampled.push({ lng: rawPts[i][0], lat: rawPts[i][1], distanceM: cumDist[i] });
    }
  } else {
    let cursor = 0;
    for (let s = 0; s < sampleCount; s++) {
      const target = (totalDist * s) / (sampleCount - 1);
      while (cursor < rawPts.length - 2 && cumDist[cursor + 1] < target) {
        cursor++;
      }
      const d0 = cumDist[cursor];
      const d1 = cumDist[cursor + 1];
      const t = d1 > d0 ? (target - d0) / (d1 - d0) : 0;
      const lng = rawPts[cursor][0] + (rawPts[cursor + 1][0] - rawPts[cursor][0]) * t;
      const lat = rawPts[cursor][1] + (rawPts[cursor + 1][1] - rawPts[cursor][1]) * t;
      sampled.push({ lng, lat, distanceM: target });
    }
  }

  try {
    const lats = sampled.map((p) => p.lat.toFixed(5)).join(',');
    const lngs = sampled.map((p) => p.lng.toFixed(5)).join(',');
    const resp = await fetch(
      `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lngs}`,
      { signal: AbortSignal.timeout(8000) },
    );
    if (!resp.ok) {
      res.status(502).json({ error: 'Elevation profile service unavailable.' });
      return;
    }
    const data = (await resp.json()) as { elevation?: number[] };
    const elevs = data.elevation ?? [];
    const points = sampled
      .map((p, idx) => ({
        distanceM: Math.round(p.distanceM),
        elevationM: typeof elevs[idx] === 'number' ? Math.round(elevs[idx]) : 0,
        lat: p.lat,
        lng: p.lng,
      }));

    let minElevM: number | null = null;
    let maxElevM: number | null = null;
    let totalAscentM = 0;
    let totalDescentM = 0;
    for (let i = 0; i < points.length; i++) {
      const e = points[i].elevationM;
      if (minElevM === null || e < minElevM) minElevM = e;
      if (maxElevM === null || e > maxElevM) maxElevM = e;
      if (i > 0) {
        const diff = e - points[i - 1].elevationM;
        if (diff > 0) totalAscentM += diff;
        else totalDescentM += Math.abs(diff);
      }
    }

    res.json({ points, minElevM, maxElevM, totalAscentM, totalDescentM });
  } catch (error) {
    console.error('Elevation profile error:', error);
    res.status(502).json({ error: 'Elevation profile service unavailable.' });
  }
});

// Live Precipitation Radar Proxy (RainViewer Public API — no API key required)
app.get('/api/radar', async (_req: Request, res: Response) => {
  const cacheKey = 'rainviewer:maps';
  const cached = getCached<unknown>(cacheKey);
  if (cached) {
    res.json(cached);
    return;
  }

  try {
    const resp = await fetch('https://api.rainviewer.com/public/weather-maps.json', {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(6000),
    });
    if (!resp.ok) {
      res.status(502).json({ available: false, generated: null, frames: [] });
      return;
    }
    const data = (await resp.json()) as {
      generated?: number;
      host?: string;
      radar?: {
        past?: Array<{ time: number; path: string }>;
        nowcast?: Array<{ time: number; path: string }>;
      };
    };
    const host = data.host || 'https://tilecache.rainviewer.com';
    const past = (data.radar?.past ?? []).map((f) => ({
      time: f.time,
      path: f.path,
      isNowcast: false,
      tileUrl: `${host}${f.path}/256/{z}/{x}/{y}/6/1_1.png`,
    }));
    const nowcast = (data.radar?.nowcast ?? []).map((f) => ({
      time: f.time,
      path: f.path,
      isNowcast: true,
      tileUrl: `${host}${f.path}/256/{z}/{x}/{y}/6/1_1.png`,
    }));
    const payload = {
      available: past.length + nowcast.length > 0,
      generated: data.generated ?? null,
      frames: [...past, ...nowcast],
    };
    setCached(cacheKey, payload, 300_000);
    res.json(payload);
  } catch (error) {
    console.error('RainViewer radar proxy error:', error);
    res.status(502).json({ available: false, generated: null, frames: [] });
  }
});

// ---------------------------------------------------------------------------
// Live Global Weather & Local Time Proxy (Open-Meteo — free, no key required)
// ---------------------------------------------------------------------------
const WMO_LABELS: Record<number, string> = {
  0: 'Clear sky',
  1: 'Mainly clear',
  2: 'Partly cloudy',
  3: 'Overcast',
  45: 'Fog',
  48: 'Rime fog',
  51: 'Light drizzle',
  53: 'Drizzle',
  55: 'Dense drizzle',
  56: 'Freezing drizzle',
  57: 'Heavy freezing drizzle',
  61: 'Light rain',
  63: 'Rain',
  65: 'Heavy rain',
  66: 'Freezing rain',
  67: 'Heavy freezing rain',
  71: 'Light snow',
  73: 'Snow',
  75: 'Heavy snow',
  77: 'Snow grains',
  80: 'Rain showers',
  81: 'Heavy showers',
  82: 'Violent showers',
  85: 'Snow showers',
  86: 'Heavy snow showers',
  95: 'Thunderstorm',
  96: 'Thunderstorm with hail',
  99: 'Severe thunderstorm',
};

app.get('/api/weather', async (req: Request, res: Response) => {
  const lat = Number(req.query['lat']);
  const lng = Number(req.query['lng']);
  if (!clampLat(lat) || !clampLng(lng)) {
    res.status(400).json({ error: 'Invalid coordinates.' });
    return;
  }
  const cacheKey = `wx:${lat.toFixed(2)},${lng.toFixed(2)}`;
  const cached = getCached<unknown>(cacheKey);
  if (cached) {
    res.json(cached);
    return;
  }

  try {
    const url = new URL('https://api.open-meteo.com/v1/forecast');
    url.searchParams.set('latitude', String(lat));
    url.searchParams.set('longitude', String(lng));
    url.searchParams.set(
      'current',
      'temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m,wind_direction_10m',
    );
    url.searchParams.set('daily', 'sunrise,sunset');
    url.searchParams.set('timezone', 'auto');
    url.searchParams.set('forecast_days', '1');

    const resp = await fetch(url.toString(), { signal: AbortSignal.timeout(5500) });
    if (!resp.ok) {
      res.status(502).json({ error: 'Weather service unavailable.' });
      return;
    }
    const data = (await resp.json()) as {
      timezone?: string;
      current?: {
        time?: string;
        temperature_2m?: number;
        apparent_temperature?: number;
        relative_humidity_2m?: number;
        is_day?: number;
        precipitation?: number;
        weather_code?: number;
        wind_speed_10m?: number;
        wind_direction_10m?: number;
      };
      daily?: {
        sunrise?: string[];
        sunset?: string[];
      };
    };

    const cur = data.current ?? {};
    const code = typeof cur.weather_code === 'number' ? cur.weather_code : null;
    const payload = {
      temperatureC: typeof cur.temperature_2m === 'number' ? cur.temperature_2m : null,
      apparentTempC: typeof cur.apparent_temperature === 'number' ? cur.apparent_temperature : null,
      humidityPct: typeof cur.relative_humidity_2m === 'number' ? cur.relative_humidity_2m : null,
      windSpeedKmh: typeof cur.wind_speed_10m === 'number' ? cur.wind_speed_10m : null,
      windDirDeg: typeof cur.wind_direction_10m === 'number' ? cur.wind_direction_10m : null,
      precipitationMm: typeof cur.precipitation === 'number' ? cur.precipitation : null,
      weatherCode: code,
      conditionLabel: code !== null ? (WMO_LABELS[code] ?? 'Variable') : 'Unknown',
      isDay: cur.is_day !== 0,
      timezone: data.timezone ?? null,
      localTime: cur.time ? cur.time.slice(11, 16) : null,
      sunrise: data.daily?.sunrise?.[0] ? data.daily.sunrise[0].slice(11, 16) : null,
      sunset: data.daily?.sunset?.[0] ? data.daily.sunset[0].slice(11, 16) : null,
    };
    setCached(cacheKey, payload, 120_000);
    res.json(payload);
  } catch (error) {
    console.error('Weather proxy error:', error);
    res.status(502).json({ error: 'Weather service unavailable.' });
  }
});

// ---------------------------------------------------------------------------
// Real Multi-Mode Routing Proxy (FOSSGIS OSRM + router.project-osrm.org fallback)
// ---------------------------------------------------------------------------
function formatOsrmStep(step: {
  name?: string;
  maneuver?: {
    type?: string;
    modifier?: string;
    location?: [number, number];
  };
  distance?: number;
  duration?: number;
}): string {
  const mType = step.maneuver?.type ?? 'continue';
  const mod = step.maneuver?.modifier ? step.maneuver.modifier.replace(/-/g, ' ') : '';
  const road = step.name?.trim() ? ` onto ${step.name.trim()}` : '';
  if (mType === 'depart') return `Head ${mod || 'forward'}${road}`;
  if (mType === 'arrive') return `Arrive at destination`;
  if (mType === 'roundabout' || mType === 'rotary') return `Enter roundabout${road}`;
  if (mType === 'turn') return `Turn ${mod}${road}`.trim();
  if (mType === 'new name') return `Continue${road}`;
  if (mType === 'merge') return `Merge ${mod}${road}`.trim();
  if (mType === 'fork') return `Keep ${mod}${road}`.trim();
  if (mType === 'end of road') return `Turn ${mod} at end of road${road}`.trim();
  return `${mType.charAt(0).toUpperCase() + mType.slice(1)} ${mod}${road}`.trim();
}

app.get('/api/route', async (req: Request, res: Response) => {
  const modeParam = String(req.query['mode'] ?? 'driving');
  const mode =
    modeParam === 'walking' || modeParam === 'cycling' ? modeParam : 'driving';
  const fromLat = Number(req.query['fromLat']);
  const fromLng = Number(req.query['fromLng']);
  const toLat = Number(req.query['toLat']);
  const toLng = Number(req.query['toLng']);

  if (!clampLat(fromLat) || !clampLng(fromLng) || !clampLat(toLat) || !clampLng(toLng)) {
    res.status(400).json({ error: 'Invalid start or destination coordinates.' });
    return;
  }

  const waypointsParam = String(req.query['waypoints'] ?? '').trim();
  const extraCoords: string[] = [];
  if (waypointsParam) {
    for (const pair of waypointsParam.split(';').slice(0, 8)) {
      const [lngStr, latStr] = pair.split(',');
      const wLng = Number(lngStr);
      const wLat = Number(latStr);
      if (clampLat(wLat) && clampLng(wLng)) {
        extraCoords.push(`${wLng},${wLat}`);
      }
    }
  }

  const allCoords = [`${fromLng},${fromLat}`, ...extraCoords, `${toLng},${toLat}`];
  const coordsStr = allCoords.join(';');
  const altFlag = extraCoords.length === 0 ? 'true' : 'false';
  const candidates: Array<{ url: string; provider: string }> = [];

  if (mode === 'driving') {
    candidates.push({
      url: `https://routing.openstreetmap.de/routed-car/route/v1/driving/${coordsStr}?overview=full&geometries=geojson&steps=true&alternatives=${altFlag}`,
      provider: 'FOSSGIS OSRM (Car)',
    });
    candidates.push({
      url: `https://router.project-osrm.org/route/v1/driving/${coordsStr}?overview=full&geometries=geojson&steps=true&alternatives=${altFlag}`,
      provider: 'Project OSRM (Car)',
    });
  } else if (mode === 'walking') {
    candidates.push({
      url: `https://routing.openstreetmap.de/routed-foot/route/v1/foot/${coordsStr}?overview=full&geometries=geojson&steps=true&alternatives=${altFlag}`,
      provider: 'FOSSGIS OSRM (Walking)',
    });
  } else {
    candidates.push({
      url: `https://routing.openstreetmap.de/routed-bike/route/v1/bike/${coordsStr}?overview=full&geometries=geojson&steps=true&alternatives=${altFlag}`,
      provider: 'FOSSGIS OSRM (Cycling)',
    });
  }

  for (const candidate of candidates) {
    try {
      const resp = await fetch(candidate.url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(9000),
      });
      if (!resp.ok) continue;
      const data = (await resp.json()) as {
        code?: string;
        message?: string;
        routes?: Array<{
          distance: number;
          duration: number;
          geometry: { type: 'LineString'; coordinates: number[][] };
          legs?: Array<{
            summary?: string;
            steps?: Array<{
              name?: string;
              distance?: number;
              duration?: number;
              maneuver?: {
                type?: string;
                modifier?: string;
                location?: [number, number];
              };
            }>;
          }>;
        }>;
      };

      if (data.code !== 'Ok' || !data.routes?.length) {
        if (data.code === 'NoRoute') {
          res.json({
            routes: [],
            error: 'No drivable/walkable route found between these coordinates.',
          });
          return;
        }
        continue;
      }

      const routes = data.routes.slice(0, 3).map((r, idx) => {
        const legs = r.legs ?? [];
        const summaryParts = legs
          .map((l) => l.summary?.trim())
          .filter((s): s is string => Boolean(s));
        const combinedSteps = legs.flatMap((l) => l.steps ?? []);
        return {
          id: `route-${mode}-${idx}`,
          summary:
            summaryParts.length > 0
              ? summaryParts.join(' → ')
              : `Route ${idx + 1}`,
          distanceM: r.distance,
          durationS: r.duration,
          geometry: r.geometry,
          profile: mode,
          provider: candidate.provider,
          steps: combinedSteps.map((s) => ({
            instruction: formatOsrmStep(s),
            name: s.name || '',
            distanceM: s.distance ?? 0,
            durationS: s.duration ?? 0,
            maneuverType: s.maneuver?.type ?? 'continue',
            maneuverModifier: s.maneuver?.modifier,
            location: s.maneuver?.location ?? [fromLng, fromLat],
          })),
        };
      });

      res.json({ routes, provider: candidate.provider });
      return;
    } catch (error) {
      console.error(`Route provider failed (${candidate.provider}):`, error);
    }
  }

  res.status(502).json({
    routes: [],
    error: `Routing service for ${mode} directions is currently unavailable. Try another mode or retry shortly.`,
  });
});

// ---------------------------------------------------------------------------
// Honest Licensed Street-Level Imagery Discovery (Mapillary -> Wikimedia Commons)
// ---------------------------------------------------------------------------
function approxDistanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371008.8;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

app.get('/api/street-imagery', async (req: Request, res: Response) => {
  const lat = Number(req.query['lat']);
  const lng = Number(req.query['lng']);
  const requestedRadius = Number(req.query['radius'] || 5000);
  const radiusM = Math.min(Math.max(Number.isFinite(requestedRadius) ? requestedRadius : 5000, 200), 10000);
  if (!clampLat(lat) || !clampLng(lng)) {
    res.status(400).json({ error: 'Invalid coordinates.' });
    return;
  }

  const mapillaryToken = process.env['MAPILLARY_ACCESS_TOKEN']?.trim();
  const cacheKey = `street-v2:${lat.toFixed(3)},${lng.toFixed(3)}:${radiusM}:${mapillaryToken ? 'm' : 'w'}`;
  const cached = getCached<unknown>(cacheKey);
  if (cached) {
    res.json(cached);
    return;
  }

  type ImageryEntry = {
    id: string;
    title: string;
    imageUrl: string;
    thumbUrl: string;
    lat: number;
    lng: number;
    distanceM: number;
    compassAngle: number | null;
    capturedAt: string | null;
    author: string | null;
    license: string | null;
    sourceUrl: string;
    source: 'mapillary' | 'wikimedia';
    isPano: boolean;
  };

  // 1) Try Mapillary Graph API first when token is configured
  if (mapillaryToken) {
    try {
      const degPad = Math.min(radiusM, 5000) / 111320;
      const lngPad = degPad / Math.max(Math.cos((lat * Math.PI) / 180), 0.2);
      const bbox = `${(lng - lngPad).toFixed(5)},${(lat - degPad).toFixed(5)},${(lng + lngPad).toFixed(5)},${(lat + degPad).toFixed(5)}`;
      const mUrl = `https://graph.mapillary.com/images?access_token=${encodeURIComponent(mapillaryToken)}&fields=id,thumb_1024_url,thumb_2048_url,computed_geometry,compass_angle,captured_at,is_pano&bbox=${bbox}&limit=16`;
      const mResp = await fetch(mUrl, { signal: AbortSignal.timeout(7000) });
      if (mResp.ok) {
        const mData = (await mResp.json()) as {
          data?: Array<{
            id: string;
            thumb_1024_url?: string;
            thumb_2048_url?: string;
            computed_geometry?: { coordinates?: [number, number] };
            compass_angle?: number;
            captured_at?: number;
            is_pano?: boolean;
          }>;
        };
        const items: ImageryEntry[] = (mData.data ?? [])
          .filter((d) => d.computed_geometry?.coordinates && (d.thumb_2048_url || d.thumb_1024_url))
          .map((d) => {
            const [iLng, iLat] = d.computed_geometry!.coordinates!;
            return {
              id: `mapillary-${d.id}`,
              title: d.is_pano ? '360° Street Panorama' : 'Street-Level Sequence',
              imageUrl: d.thumb_2048_url || d.thumb_1024_url || '',
              thumbUrl: d.thumb_1024_url || d.thumb_2048_url || '',
              lat: iLat,
              lng: iLng,
              distanceM: Math.round(approxDistanceM(lat, lng, iLat, iLng)),
              compassAngle: d.compass_angle ?? null,
              capturedAt: d.captured_at ? new Date(d.captured_at).toISOString().slice(0, 10) : null,
              author: 'Mapillary contributor',
              license: 'CC BY-SA 4.0',
              sourceUrl: `https://www.mapillary.com/app/?pKey=${d.id}`,
              source: 'mapillary' as const,
              isPano: Boolean(d.is_pano),
            };
          })
          .sort((a, b) => a.distanceM - b.distanceM);

        if (items.length > 0) {
          const payload = {
            available: true,
            providerUsed: 'mapillary',
            mapillaryConfigured: true,
            radiusM,
            note: 'Real street-level imagery served via Mapillary Graph API.',
            items,
          };
          setCached(cacheKey, payload, 180_000);
          res.json(payload);
          return;
        }
      }
    } catch (error) {
      console.error('Mapillary API lookup error:', error);
    }
  }

  const badTitleRegex = /(logo|coat_of_arms|flag_of|seal_of|icon|map_of|diagram|emblem|locator|stub|chart|stamp|signature|meme|screenshot|poster|banner|flyer|plaque|collage|comic|cartoon|drawing|sketch|illustration|\.svg|\.pdf|\.tif)/i;
  const collected: ImageryEntry[] = [];
  const seenUrls = new Set<string>();

  const pushUnique = (item: ImageryEntry) => {
    const key = item.title.toLowerCase();
    if (!item.imageUrl || seenUrls.has(key) || badTitleRegex.test(item.title) || badTitleRegex.test(item.imageUrl)) {
      return;
    }
    seenUrls.add(key);
    collected.push(item);
  };

  // Query both English Wikipedia Geosearch (landmark/city street photos) and Wikimedia Commons Geosearch
  const queryRadii = radiusM < 10000 ? [radiusM, 10000] : [10000];

  for (const r of queryRadii) {
    if (collected.length >= 6) break;

    const wikiGeoUrl = new URL('https://en.wikipedia.org/w/api.php');
    wikiGeoUrl.searchParams.set('action', 'query');
    wikiGeoUrl.searchParams.set('generator', 'geosearch');
    wikiGeoUrl.searchParams.set('ggscoord', `${lat}|${lng}`);
    wikiGeoUrl.searchParams.set('ggsradius', String(r));
    wikiGeoUrl.searchParams.set('ggslimit', '20');
    wikiGeoUrl.searchParams.set('prop', 'pageimages|coordinates|info');
    wikiGeoUrl.searchParams.set('inprop', 'url');
    wikiGeoUrl.searchParams.set('pithumbsize', '1400');
    wikiGeoUrl.searchParams.set('format', 'json');

    const commonsUrl = new URL('https://commons.wikimedia.org/w/api.php');
    commonsUrl.searchParams.set('action', 'query');
    commonsUrl.searchParams.set('generator', 'geosearch');
    commonsUrl.searchParams.set('ggsnamespace', '6');
    commonsUrl.searchParams.set('ggscoord', `${lat}|${lng}`);
    commonsUrl.searchParams.set('ggsradius', String(r));
    commonsUrl.searchParams.set('ggslimit', '18');
    commonsUrl.searchParams.set('prop', 'imageinfo|coordinates');
    commonsUrl.searchParams.set('iiprop', 'url|extmetadata|dimensions|mime');
    commonsUrl.searchParams.set('iiurlwidth', '1400');
    commonsUrl.searchParams.set('format', 'json');

    const [wikiRes, commonsRes] = await Promise.allSettled([
      fetch(wikiGeoUrl.toString(), { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(7000) }),
      fetch(commonsUrl.toString(), { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(7000) }),
    ]);

    if (wikiRes.status === 'fulfilled' && wikiRes.value.ok) {
      try {
        const wData = (await wikiRes.value.json()) as {
          query?: {
            pages?: Record<
              string,
              {
                pageid: number;
                title: string;
                fullurl?: string;
                thumbnail?: { source: string; width: number; height: number };
                coordinates?: Array<{ lat: number; lon: number }>;
              }
            >;
          };
        };
        for (const p of Object.values(wData.query?.pages ?? {})) {
          const thumb = p.thumbnail;
          const coord = p.coordinates?.[0];
          if (!thumb?.source || !coord) continue;
          const ratio = thumb.width && thumb.height ? thumb.width / Math.max(thumb.height, 1) : 1;
          pushUnique({
            id: `wp-${p.pageid}`,
            title: p.title,
            imageUrl: thumb.source,
            thumbUrl: thumb.source,
            lat: coord.lat,
            lng: coord.lon,
            distanceM: Math.round(approxDistanceM(lat, lng, coord.lat, coord.lon)),
            compassAngle: null,
            capturedAt: null,
            author: 'Wikimedia / Wikipedia',
            license: 'CC BY-SA',
            sourceUrl: p.fullurl || `https://en.wikipedia.org/?curid=${p.pageid}`,
            source: 'wikimedia',
            isPano: ratio >= 1.9,
          });
        }
      } catch (e) {
        console.error('Wikipedia geosearch parse error:', e);
      }
    }

    if (commonsRes.status === 'fulfilled' && commonsRes.value.ok) {
      try {
        const cData = (await commonsRes.value.json()) as {
          query?: {
            pages?: Record<
              string,
              {
                pageid: number;
                title: string;
                coordinates?: Array<{ lat: number; lon: number }>;
                imageinfo?: Array<{
                  url?: string;
                  thumburl?: string;
                  descriptionurl?: string;
                  width?: number;
                  height?: number;
                  mime?: string;
                  extmetadata?: Record<string, { value?: string }>;
                }>;
              }
            >;
          };
        };
        for (const p of Object.values(cData.query?.pages ?? {})) {
          const info = p.imageinfo?.[0];
          const coord = p.coordinates?.[0];
          const mime = info?.mime ?? '';
          if (!info || !coord || (mime !== 'image/jpeg' && mime !== 'image/png' && mime !== 'image/webp')) {
            continue;
          }
          const imgUrl = info.thumburl || info.url || '';
          if (!imgUrl) continue;
          const meta = info.extmetadata ?? {};
          const stripHtml = (s?: string) => (s ? s.replace(/<[^>]*>/g, '').trim() : null);
          const ratio = info.width && info.height ? info.width / Math.max(info.height, 1) : 1;
          pushUnique({
            id: `wiki-${p.pageid}`,
            title: p.title.replace(/^File:/, '').replace(/\.[a-zA-Z0-9]+$/, '').replace(/_/g, ' '),
            imageUrl: imgUrl,
            thumbUrl: imgUrl,
            lat: coord.lat,
            lng: coord.lon,
            distanceM: Math.round(approxDistanceM(lat, lng, coord.lat, coord.lon)),
            compassAngle: null,
            capturedAt: stripHtml(meta['DateTimeOriginal']?.value)?.slice(0, 10) || null,
            author: stripHtml(meta['Artist']?.value)?.slice(0, 60) || 'Wikimedia contributor',
            license: stripHtml(meta['LicenseShortName']?.value) || 'CC License',
            sourceUrl: info.descriptionurl || `https://commons.wikimedia.org/?curid=${p.pageid}`,
            source: 'wikimedia',
            isPano: ratio >= 1.9,
          });
        }
      } catch (e) {
        console.error('Wikimedia Commons parse error:', e);
      }
    }
  }

  // 3) Regional fallback: reverse geocode city/state/country -> Wikipedia page image
  let usedRegionalFallback = false;
  if (collected.length === 0) {
    try {
      const revUrl = new URL('https://nominatim.openstreetmap.org/reverse');
      revUrl.searchParams.set('lat', String(lat));
      revUrl.searchParams.set('lon', String(lng));
      revUrl.searchParams.set('format', 'jsonv2');
      revUrl.searchParams.set('zoom', '10');
      revUrl.searchParams.set('addressdetails', '1');
      const revResp = await fetch(revUrl.toString(), {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(5000),
      });
      if (revResp.ok) {
        const revData = (await revResp.json()) as {
          address?: Record<string, string>;
        };
        const titles = [
          revData.address?.['city'],
          revData.address?.['town'],
          revData.address?.['state'],
          revData.address?.['country'],
        ].filter((t): t is string => Boolean(t));

        if (titles.length > 0) {
          const wpTitleUrl = new URL('https://en.wikipedia.org/w/api.php');
          wpTitleUrl.searchParams.set('action', 'query');
          wpTitleUrl.searchParams.set('titles', titles.join('|'));
          wpTitleUrl.searchParams.set('redirects', '1');
          wpTitleUrl.searchParams.set('prop', 'pageimages|coordinates|info');
          wpTitleUrl.searchParams.set('inprop', 'url');
          wpTitleUrl.searchParams.set('pithumbsize', '1400');
          wpTitleUrl.searchParams.set('format', 'json');
          const wpResp = await fetch(wpTitleUrl.toString(), {
            headers: { 'User-Agent': USER_AGENT },
            signal: AbortSignal.timeout(6000),
          });
          if (wpResp.ok) {
            const wpData = (await wpResp.json()) as {
              query?: {
                pages?: Record<
                  string,
                  {
                    pageid: number;
                    title: string;
                    fullurl?: string;
                    thumbnail?: { source: string };
                    coordinates?: Array<{ lat: number; lon: number }>;
                  }
                >;
              };
            };
            for (const p of Object.values(wpData.query?.pages ?? {})) {
              if (!p.thumbnail?.source) continue;
              const cLat = p.coordinates?.[0]?.lat ?? lat;
              const cLng = p.coordinates?.[0]?.lon ?? lng;
              pushUnique({
                id: `reg-${p.pageid}`,
                title: `${p.title} (Regional view)`,
                imageUrl: p.thumbnail.source,
                thumbUrl: p.thumbnail.source,
                lat: cLat,
                lng: cLng,
                distanceM: Math.round(approxDistanceM(lat, lng, cLat, cLng)),
                compassAngle: null,
                capturedAt: null,
                author: 'Wikipedia / Wikimedia Commons',
                license: 'CC BY-SA',
                sourceUrl: p.fullurl || `https://en.wikipedia.org/?curid=${p.pageid}`,
                source: 'wikimedia',
                isPano: false,
              });
              usedRegionalFallback = true;
            }
          }
        }
      }
    } catch (error) {
      console.error('Regional street imagery fallback error:', error);
    }
  }

  collected.sort((a, b) => a.distanceM - b.distanceM);
  const items = collected.slice(0, 16);

  const payload = {
    available: items.length > 0,
    providerUsed: items.length > 0 ? 'wikimedia' : 'none',
    mapillaryConfigured: Boolean(mapillaryToken),
    radiusM,
    note:
      items.length > 0
        ? usedRegionalFallback
          ? 'Exact street-level photos are unavailable here; showing verified regional landmark imagery.'
          : mapillaryToken
            ? 'Showing nearby licensed ground-level landmark & street imagery (Wikimedia / Wikipedia).'
            : 'Showing verified nearby ground-level imagery across up to 10 km. Add MAPILLARY_ACCESS_TOKEN for continuous 360° street sequences.'
        : `No licensed street-level or regional imagery found near these coordinates (e.g., open ocean).`,
    items,
  };
  setCached(cacheKey, payload, 180_000);
  res.json(payload);
});

// ---------------------------------------------------------------------------
// Public Share Token Read Endpoint (revocable consent-based sharing)
// ---------------------------------------------------------------------------
app.get('/api/shares/token/:token', async (req: Request, res: Response) => {
  const token = String(req.params['token'] ?? '').trim();
  if (token.length < 8 || token.length > 100) {
    res.status(400).json({ error: 'Invalid share token.' });
    return;
  }
  try {
    const shared = await getSharedLocationByToken(token);
    if (!shared) {
      res.status(404).json({ error: 'This location share is inactive, revoked, or expired.' });
      return;
    }
    res.json({ shared });
  } catch {
    res.status(500).json({ error: 'Failed to load shared location.' });
  }
});

// ---------------------------------------------------------------------------
// Live International Space Station (ISS) Orbital Telemetry Proxy
// ---------------------------------------------------------------------------
interface IssTelemetry {
  lat: number;
  lng: number;
  altitudeKm: number;
  velocityKmh: number;
  visibility: string;
  footprintKm: number;
  timestamp: number;
}
let lastGoodIss: IssTelemetry | null = null;
let issInFlight: Promise<IssTelemetry | null> | null = null;

async function fetchUpstreamIss(): Promise<IssTelemetry | null> {
  // Primary: WhereTheISS.at (includes altitude, velocity, visibility & footprint)
  try {
    const resp = await fetch('https://api.wheretheiss.at/v1/satellites/25544', {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(9000),
    });
    if (resp.ok) {
      const d = (await resp.json()) as {
        latitude: number;
        longitude: number;
        altitude: number;
        velocity: number;
        visibility: string;
        footprint: number;
        timestamp: number;
      };
      if (Number.isFinite(d.latitude) && Number.isFinite(d.longitude)) {
        const payload = {
          lat: d.latitude,
          lng: d.longitude,
          altitudeKm: Math.round(d.altitude * 10) / 10,
          velocityKmh: Math.round(d.velocity),
          visibility: d.visibility || 'tracked',
          footprintKm: Math.round(d.footprint),
          timestamp: d.timestamp,
        };
        lastGoodIss = payload;
        return payload;
      }
    }
  } catch {
    // Fall through to secondary ISS feed
  }

  // Secondary fallback: Open-Notify live ISS position
  try {
    const resp = await fetch('http://api.open-notify.org/iss-now.json', {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(7000),
    });
    if (resp.ok) {
      const d = (await resp.json()) as {
        timestamp?: number;
        iss_position?: { latitude?: string; longitude?: string };
      };
      const lat = Number(d.iss_position?.latitude);
      const lng = Number(d.iss_position?.longitude);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        const payload = {
          lat,
          lng,
          altitudeKm: lastGoodIss?.altitudeKm ?? 420,
          velocityKmh: lastGoodIss?.velocityKmh ?? 27600,
          visibility: lastGoodIss?.visibility ?? 'tracked',
          footprintKm: lastGoodIss?.footprintKm ?? 4500,
          timestamp: d.timestamp ?? Math.floor(Date.now() / 1000),
        };
        lastGoodIss = payload;
        return payload;
      }
    }
  } catch {
    // Both live feeds briefly unreachable; caller serves lastGoodIss if available
  }

  return null;
}

app.get('/api/iss', async (_req: Request, res: Response) => {
  const cacheKey = 'iss:position';
  const cached = getCached<typeof lastGoodIss>(cacheKey);
  if (cached) {
    res.json(cached);
    return;
  }

  if (!issInFlight) {
    issInFlight = fetchUpstreamIss().finally(() => {
      issInFlight = null;
    });
  }

  const fresh = await issInFlight;
  if (fresh) {
    setCached(cacheKey, fresh, 6000);
    res.json(fresh);
    return;
  }

  if (lastGoodIss) {
    res.json(lastGoodIss);
    return;
  }

  res.status(503).json({ error: 'ISS telemetry temporarily unavailable.' });
});

// ---------------------------------------------------------------------------
// Consent-Based Quick Mobile Device Beacon (ephemeral, revocable, 24h TTL)
// ---------------------------------------------------------------------------
interface BeaconPoint {
  lat: number;
  lng: number;
  accuracyM: number | null;
  speedMps: number | null;
  headingDeg: number | null;
  timestamp: number;
}
interface BeaconRecord {
  id: string;
  label: string;
  writeKey: string;
  readKey: string;
  createdAt: number;
  expiresAt: number;
  active: boolean;
  latest: BeaconPoint | null;
  trail: BeaconPoint[];
}

const beaconStore = new Map<string, BeaconRecord>();
const BEACON_TTL_MS = 24 * 60 * 60 * 1000;
const BEACON_MAX_SESSIONS = 200;

function pruneBeacons() {
  const now = Date.now();
  for (const [id, rec] of beaconStore.entries()) {
    if (rec.expiresAt <= now) beaconStore.delete(id);
  }
  while (beaconStore.size > BEACON_MAX_SESSIONS) {
    const oldest = beaconStore.keys().next().value;
    if (!oldest) break;
    beaconStore.delete(oldest);
  }
}

function timingSafeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

app.post('/api/beacon', beaconCreateLimiter, (req: Request, res: Response) => {
  pruneBeacons();
  const schema = z.object({
    label: z.string().trim().min(1).max(60).optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  const label = parsed.success && parsed.data.label ? parsed.data.label : 'Mobile Device';
  const id = crypto.randomBytes(9).toString('base64url');
  const writeKey = crypto.randomBytes(16).toString('base64url');
  const readKey = crypto.randomBytes(16).toString('base64url');
  const now = Date.now();
  const record: BeaconRecord = {
    id,
    label,
    writeKey,
    readKey,
    createdAt: now,
    expiresAt: now + BEACON_TTL_MS,
    active: true,
    latest: null,
    trail: [],
  };
  beaconStore.set(id, record);
  res.status(201).json({
    id,
    label,
    writeKey,
    readKey,
    expiresAt: record.expiresAt,
  });
});

app.post('/api/beacon/:id/update', beaconUpdateLimiter, (req: Request, res: Response) => {
  pruneBeacons();
  const id = String(req.params['id'] ?? '').trim();
  const rec = beaconStore.get(id);
  if (!rec || !rec.active) {
    res.status(404).json({ error: 'Pairing session expired or stopped.' });
    return;
  }
  const schema = z.object({
    writeKey: z.string().min(8).max(80),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    accuracyM: z.number().nonnegative().nullable().optional(),
    speedMps: z.number().nonnegative().nullable().optional(),
    headingDeg: z.number().nullable().optional(),
    label: z.string().trim().min(1).max(60).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid location update payload.' });
    return;
  }
  if (!timingSafeMatch(parsed.data.writeKey, rec.writeKey)) {
    res.status(403).json({ error: 'Invalid beacon write key.' });
    return;
  }
  if (parsed.data.label) rec.label = parsed.data.label;
  const pt: BeaconPoint = {
    lat: parsed.data.lat,
    lng: parsed.data.lng,
    accuracyM: parsed.data.accuracyM ?? null,
    speedMps: parsed.data.speedMps ?? null,
    headingDeg: parsed.data.headingDeg ?? null,
    timestamp: Date.now(),
  };
  rec.latest = pt;
  rec.trail.push(pt);
  if (rec.trail.length > 60) rec.trail.shift();
  res.json({ ok: true, timestamp: pt.timestamp });
});

app.get('/api/beacon/:id', (req: Request, res: Response) => {
  pruneBeacons();
  const id = String(req.params['id'] ?? '').trim();
  const readKey = String(req.query['readKey'] ?? req.header('x-beacon-key') ?? '').trim();
  const rec = beaconStore.get(id);
  if (!rec) {
    res.status(404).json({ error: 'Pairing session not found or expired.' });
    return;
  }
  if (!readKey || !timingSafeMatch(readKey, rec.readKey)) {
    res.status(403).json({ error: 'Invalid beacon read key.' });
    return;
  }
  res.json({
    id: rec.id,
    label: rec.label,
    active: rec.active,
    expiresAt: rec.expiresAt,
    latest: rec.latest,
    trail: rec.trail,
  });
});

app.delete('/api/beacon/:id', (req: Request, res: Response) => {
  const id = String(req.params['id'] ?? '').trim();
  const key = String(req.query['key'] ?? req.header('x-beacon-key') ?? '').trim();
  const rec = beaconStore.get(id);
  if (!rec) {
    res.json({ ok: true });
    return;
  }
  const matchesWrite = key && timingSafeMatch(key, rec.writeKey);
  const matchesRead = key && timingSafeMatch(key, rec.readKey);
  if (!matchesWrite && !matchesRead) {
    res.status(403).json({ error: 'Unauthorized to stop this beacon.' });
    return;
  }
  beaconStore.delete(id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Protected User Profile, Markers, Saved Routes, History & Sharing Routes
// ---------------------------------------------------------------------------
const markerCreateSchema = z.object({
  title: z.string().min(1).max(120),
  description: z.string().max(600).optional(),
  category: z.string().min(1).max(40).default('landmark'),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  elevationM: z.number().nullable().optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
});

const savedRouteSchema = z.object({
  name: z.string().min(1).max(140),
  mode: z.enum(['driving', 'walking', 'cycling']),
  originLabel: z.string().min(1).max(200),
  originLat: z.number().min(-90).max(90),
  originLng: z.number().min(-180).max(180),
  destLabel: z.string().min(1).max(200),
  destLat: z.number().min(-90).max(90),
  destLng: z.number().min(-180).max(180),
  distanceM: z.number().nonnegative(),
  durationS: z.number().nonnegative(),
  geometryJson: z
    .string()
    .min(10)
    .max(250_000)
    .refine((raw) => {
      try {
        const g = JSON.parse(raw) as { type?: string; coordinates?: unknown };
        return g?.type === 'LineString' && Array.isArray(g.coordinates) && g.coordinates.length >= 2;
      } catch {
        return false;
      }
    }, 'geometryJson must be a valid GeoJSON LineString'),
});

const locationUpdateSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyM: z.number().nonnegative().nullable().optional(),
  heading: z.number().nullable().optional(),
  speedMps: z.number().nullable().optional(),
});

const sharingToggleSchema = z.object({
  sharingEnabled: z.boolean(),
  shareLabel: z.string().max(80).nullable().optional(),
});

const historyPointsSchema = z.object({
  points: z
    .array(
      z.object({
        sessionId: z.string().min(1).max(80),
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
        accuracyM: z.number().nonnegative().nullable().optional(),
        altitudeM: z.number().nullable().optional(),
        speedMps: z.number().nullable().optional(),
        headingDeg: z.number().nullable().optional(),
      }),
    )
    .min(1)
    .max(50),
});

const createShareSchema = z.object({
  authorizedEmail: z.string().email().max(160),
  permissionLabel: z.enum(['viewer']).optional(),
  expiresInHours: z.number().int().min(1).max(720).nullable().optional(),
});

async function resolveUser(req: AuthRequest) {
  return req.dbUser!;
}

app.use('/api/me', authWorkspaceLimiter);
app.use('/api/markers', authWorkspaceLimiter);
app.use('/api/saved-routes', authWorkspaceLimiter);
app.use('/api/location', authWorkspaceLimiter);
app.use('/api/shares', authWorkspaceLimiter);
app.use('/api/security', securityApiLimiter);
app.use('/api/admin', securityApiLimiter);

app.get('/api/me', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = await resolveUser(req);
    res.json({ user });
  } catch {
    res.status(500).json({ error: 'Failed to load profile.' });
  }
});

app.delete('/api/me', requireAuth, async (req: AuthRequest, res: Response) => {
  const schema = z.object({ confirm: z.literal('DELETE') });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Explicit DELETE confirmation is required.' });
    return;
  }
  try {
    const user = await resolveUser(req);
    const masked = maskEmail(user.email);
    await deleteUserAccountAndData(user.id);
    void logSecurityEvent({
      userId: null,
      eventType: 'account_deleted',
      severity: 'warning',
      summary: `User account ${masked} and all associated devices, zones, and location records were deleted.`,
      actorLabel: masked,
      ipMasked: req.ipMasked ?? 'Hidden',
    });
    res.json({ deleted: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete account.' });
  }
});

app.get('/api/markers', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = await resolveUser(req);
    const markers = await listMarkersForUser(user.id);
    res.json({ markers });
  } catch {
    res.status(500).json({ error: 'Failed to load saved markers.' });
  }
});

app.post('/api/markers', requireAuth, async (req: AuthRequest, res: Response) => {
  const parsed = markerCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid marker details.' });
    return;
  }
  try {
    const user = await resolveUser(req);
    const marker = await createMarkerForUser(user.id, parsed.data);
    res.status(201).json({ marker });
  } catch {
    res.status(500).json({ error: 'Failed to save marker.' });
  }
});

app.delete('/api/markers/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  const markerId = Number(req.params['id']);
  if (!Number.isInteger(markerId) || markerId <= 0) {
    res.status(400).json({ error: 'Invalid marker id.' });
    return;
  }
  try {
    const user = await resolveUser(req);
    const deleted = await deleteMarkerForUser(user.id, markerId);
    if (!deleted) {
      res.status(404).json({ error: 'Marker not found.' });
      return;
    }
    res.json({ ok: true, id: deleted.id });
  } catch {
    res.status(500).json({ error: 'Failed to delete marker.' });
  }
});

app.get('/api/saved-routes', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = await resolveUser(req);
    const routes = await listSavedRoutes(user.id);
    res.json({ routes });
  } catch {
    res.status(500).json({ error: 'Failed to load saved routes.' });
  }
});

app.post('/api/saved-routes', requireAuth, async (req: AuthRequest, res: Response) => {
  const parsed = savedRouteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid route payload.' });
    return;
  }
  try {
    const user = await resolveUser(req);
    const route = await createSavedRoute(user.id, parsed.data);
    res.status(201).json({ route });
  } catch {
    res.status(500).json({ error: 'Failed to save route.' });
  }
});

app.delete('/api/saved-routes/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  const routeId = Number(req.params['id']);
  if (!Number.isInteger(routeId) || routeId <= 0) {
    res.status(400).json({ error: 'Invalid route id.' });
    return;
  }
  try {
    const user = await resolveUser(req);
    const deleted = await deleteSavedRoute(user.id, routeId);
    if (!deleted) {
      res.status(404).json({ error: 'Saved route not found.' });
      return;
    }
    res.json({ ok: true, id: deleted.id });
  } catch {
    res.status(500).json({ error: 'Failed to delete route.' });
  }
});

app.post('/api/location/update', requireAuth, async (req: AuthRequest, res: Response) => {
  const parsed = locationUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid GPS coordinates.' });
    return;
  }
  try {
    const user = await resolveUser(req);
    const updated = await updateUserLocation(user.id, parsed.data);
    res.json({ user: updated });
  } catch {
    res.status(500).json({ error: 'Failed to update location.' });
  }
});

app.put('/api/location/sharing', requireAuth, async (req: AuthRequest, res: Response) => {
  const parsed = sharingToggleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid sharing settings.' });
    return;
  }
  try {
    const user = await resolveUser(req);
    const updated = await setUserSharingState(
      user.id,
      parsed.data.sharingEnabled,
      parsed.data.shareLabel,
    );
    res.json({ user: updated });
  } catch {
    res.status(500).json({ error: 'Failed to update sharing state.' });
  }
});

app.get('/api/location/history', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = await resolveUser(req);
    const history = await listLocationHistory(user.id, 500);
    res.json({ history });
  } catch {
    res.status(500).json({ error: 'Failed to load location history.' });
  }
});

app.post('/api/location/history', requireAuth, async (req: AuthRequest, res: Response) => {
  const parsed = historyPointsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid location history payload.' });
    return;
  }
  try {
    const user = await resolveUser(req);
    const inserted = await recordLocationHistoryPoints(user.id, parsed.data.points);
    res.status(201).json({ count: inserted.length });
  } catch {
    res.status(500).json({ error: 'Failed to record location history.' });
  }
});

app.delete('/api/location/history', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = await resolveUser(req);
    await clearLocationHistory(user.id);
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to clear location history.' });
  }
});

app.get('/api/shares', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = await resolveUser(req);
    const shares = await listMyShares(user.id);
    res.json({ shares });
  } catch {
    res.status(500).json({ error: 'Failed to load location shares.' });
  }
});

app.post('/api/shares', requireAuth, async (req: AuthRequest, res: Response) => {
  const parsed = createShareSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a valid email address.' });
    return;
  }
  try {
    const user = await resolveUser(req);
    const share = await createLocationShare(
      user.id,
      parsed.data.authorizedEmail,
      parsed.data.permissionLabel ?? 'viewer',
      parsed.data.expiresInHours ?? 24,
    );
    void logSecurityEvent({
      userId: user.id,
      eventType: 'share_created',
      severity: 'info',
      summary: `Created live location share for ${maskEmail(parsed.data.authorizedEmail)}.`,
      actorLabel: maskEmail(user.email),
      ipMasked: req.ipMasked ?? 'Hidden',
    });
    res.status(201).json({ share });
  } catch {
    res.status(500).json({ error: 'Failed to create location share.' });
  }
});

app.delete('/api/shares/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  const shareId = Number(req.params['id']);
  if (!Number.isInteger(shareId) || shareId <= 0) {
    res.status(400).json({ error: 'Invalid share id.' });
    return;
  }
  try {
    const user = await resolveUser(req);
    const deleted = await revokeLocationShare(user.id, shareId);
    if (!deleted) {
      res.status(404).json({ error: 'Share not found.' });
      return;
    }
    void logSecurityEvent({
      userId: user.id,
      eventType: 'share_revoked',
      severity: 'info',
      summary: `Revoked live location share #${deleted.id}.`,
      actorLabel: maskEmail(user.email),
      ipMasked: req.ipMasked ?? 'Hidden',
    });
    res.json({ ok: true, id: deleted.id });
  } catch {
    res.status(500).json({ error: 'Failed to revoke share.' });
  }
});

app.get('/api/shares/with-me', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const email = req.user!.email;
    if (!email) {
      res.json({ sharedUsers: [] });
      return;
    }
    const sharedUsers = await listSharedWithMe(email);
    res.json({ sharedUsers });
  } catch {
    res.status(500).json({ error: 'Failed to load authorized shared locations.' });
  }
});

// ---------------------------------------------------------------------------
// OMNIVEX Security Center (Authenticated User Self-Service)
// ---------------------------------------------------------------------------
app.get('/api/security/overview', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const overview = await getSecurityOverviewForUser(req.dbUser!.id);
    res.json({ overview });
  } catch {
    res.status(500).json({ error: 'Failed to load security overview.' });
  }
});

app.get('/api/security/sessions', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const sessions = await listUserSessions(req.dbUser!.id, req.sessionKey ?? '');
    res.json({ sessions });
  } catch {
    res.status(500).json({ error: 'Failed to load active sessions.' });
  }
});

app.post('/api/security/sessions/revoke-others', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.dbUser!;
    const revokedCount = await revokeAllOtherSessions(user.id, req.sessionKey ?? '');
    void logSecurityEvent({
      userId: user.id,
      eventType: 'session_revoked',
      severity: 'info',
      summary: `Signed out ${revokedCount} other active device session${revokedCount === 1 ? '' : 's'}.`,
      actorLabel: maskEmail(user.email),
      ipMasked: req.ipMasked ?? 'Hidden',
    });
    res.json({ ok: true, revokedCount });
  } catch {
    res.status(500).json({ error: 'Failed to sign out other sessions.' });
  }
});

app.post('/api/security/sessions/:id/revoke', requireAuth, async (req: AuthRequest, res: Response) => {
  const sessionId = Number(req.params['id']);
  if (!Number.isInteger(sessionId) || sessionId <= 0) {
    res.status(400).json({ error: 'Invalid session id.' });
    return;
  }
  try {
    const user = req.dbUser!;
    const revoked = await revokeUserSession(user.id, sessionId);
    if (!revoked) {
      res.status(404).json({ error: 'Active session not found.' });
      return;
    }
    void logSecurityEvent({
      userId: user.id,
      eventType: 'session_revoked',
      severity: 'info',
      summary: `Revoked device session: ${revoked.deviceLabel}.`,
      actorLabel: maskEmail(user.email),
      ipMasked: req.ipMasked ?? 'Hidden',
    });
    res.json({ ok: true, id: revoked.id });
  } catch {
    res.status(500).json({ error: 'Failed to revoke session.' });
  }
});

app.post('/api/security/logout', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.dbUser!;
    await revokeAllUserSessions(user.id);
    await adminAuth.revokeRefreshTokens(user.uid).catch(() => {});
    void logSecurityEvent({
      userId: user.id,
      eventType: 'logout',
      severity: 'info',
      summary: `Secure sign-out completed (${req.deviceLabel ?? 'device'}).`,
      actorLabel: maskEmail(user.email),
      ipMasked: req.ipMasked ?? 'Hidden',
    });
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to complete secure sign-out.' });
  }
});

app.get('/api/security/events', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const events = await listSecurityEventsForUser(req.dbUser!.id, 40);
    res.json({ events });
  } catch {
    res.status(500).json({ error: 'Failed to load security activity.' });
  }
});

app.post('/api/security/events/client', requireAuth, async (req: AuthRequest, res: Response) => {
  const schema = z.object({
    type: z.enum(['password_reset_requested', 'email_verification_sent', 'mfa_enrollment_started']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Unsupported event type.' });
    return;
  }
  const user = req.dbUser!;
  const labels: Record<string, string> = {
    password_reset_requested: 'Password reset link requested.',
    email_verification_sent: 'Email verification link sent.',
    mfa_enrollment_started: 'Reviewed MFA configuration instructions.',
  };
  await logSecurityEvent({
    userId: user.id,
    eventType: parsed.data.type,
    severity: 'info',
    summary: labels[parsed.data.type] ?? 'Account security action recorded.',
    actorLabel: maskEmail(user.email),
    ipMasked: req.ipMasked ?? 'Hidden',
  });
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Protected Administrator Security Dashboard (Server-Side RBAC Enforced)
// ---------------------------------------------------------------------------
app.get('/api/admin/users', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const allUsers = await listAllUsersForAdmin();
    res.json({
      users: allUsers.map((u) => ({
        id: u.id,
        email: maskEmail(u.email),
        displayName: u.displayName,
        role: u.role,
        accountStatus: u.accountStatus,
        emailVerified: u.emailVerified,
        mfaEnabled: u.mfaEnabled,
        sharingEnabled: u.sharingEnabled,
        lastLoginAt: u.lastLoginAt,
        suspendedReason: u.suspendedReason,
        createdAt: u.createdAt,
      })),
    });
  } catch {
    res.status(500).json({ error: 'Failed to load user directory.' });
  }
});

const adminUserUpdateSchema = z.object({
  role: z.enum(['user', 'analyst', 'admin']).optional(),
  accountStatus: z.enum(['active', 'suspended']).optional(),
  reason: z.string().trim().max(200).optional(),
});

app.patch('/api/admin/users/:id', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  const targetUserId = Number(req.params['id']);
  if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
    res.status(400).json({ error: 'Invalid user id.' });
    return;
  }
  const parsed = adminUserUpdateSchema.safeParse(req.body);
  if (!parsed.success || (!parsed.data.role && !parsed.data.accountStatus)) {
    res.status(400).json({ error: 'Provide a valid role or accountStatus update.' });
    return;
  }

  const actor = req.dbUser!;
  if (targetUserId === actor.id && (parsed.data.accountStatus === 'suspended' || (parsed.data.role && parsed.data.role !== 'admin'))) {
    res.status(400).json({ error: 'Administrators cannot suspend or demote their own account.' });
    return;
  }

  try {
    const updated = await updateUserRoleAndStatus(targetUserId, {
      role: parsed.data.role,
      accountStatus: parsed.data.accountStatus,
      suspendedReason: parsed.data.reason ?? null,
    });
    if (!updated) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    if (parsed.data.accountStatus === 'suspended') {
      await revokeAllUserSessions(targetUserId);
      await adminAuth.revokeRefreshTokens(updated.uid).catch(() => {});
    }

    const action = parsed.data.accountStatus === 'suspended'
      ? 'account_suspended'
      : parsed.data.accountStatus === 'active'
        ? 'account_restored'
        : 'role_changed';

    await logAdminAudit({
      actorUserId: actor.id,
      actorEmail: actor.email,
      action,
      targetUserId: updated.id,
      targetLabel: maskEmail(updated.email),
      metadata: {
        ...(parsed.data.role ? { newRole: parsed.data.role } : {}),
        ...(parsed.data.accountStatus ? { newStatus: parsed.data.accountStatus } : {}),
      },
    });
    void logSecurityEvent({
      userId: updated.id,
      eventType: action,
      severity: parsed.data.accountStatus === 'suspended' ? 'critical' : 'warning',
      summary:
        action === 'account_suspended'
          ? 'Account suspended and active sessions revoked by administrator.'
          : action === 'account_restored'
            ? 'Account restored to active status by administrator.'
            : `Account role updated to ${updated.role} by administrator.`,
      actorLabel: maskEmail(actor.email),
      ipMasked: req.ipMasked ?? 'Hidden',
    });

    res.json({
      user: {
        id: updated.id,
        email: maskEmail(updated.email),
        displayName: updated.displayName,
        role: updated.role,
        accountStatus: updated.accountStatus,
        emailVerified: updated.emailVerified,
        mfaEnabled: updated.mfaEnabled,
        sharingEnabled: updated.sharingEnabled,
        lastLoginAt: updated.lastLoginAt,
        suspendedReason: updated.suspendedReason,
        createdAt: updated.createdAt,
      },
    });
  } catch {
    res.status(500).json({ error: 'Failed to update user account.' });
  }
});

app.get('/api/admin/events', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const events = await listRecentSecurityEvents(60);
    res.json({ events });
  } catch {
    res.status(500).json({ error: 'Failed to load security events.' });
  }
});

app.get('/api/admin/audit-logs', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const logs = await listAdminAuditLogs(50);
    res.json({ logs });
  } catch {
    res.status(500).json({ error: 'Failed to load audit logs.' });
  }
});

app.get('/api/admin/api-usage', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const metrics = await listApiUsageMetrics();
    res.json({ metrics });
  } catch {
    res.status(500).json({ error: 'Failed to load API usage metrics.' });
  }
});

// ---------------------------------------------------------------------------
// OMNIVEX Enterprise Platform APIs (Devices, PostGIS Geofences, Alerts, Analytics)
// ---------------------------------------------------------------------------

const deviceReportLimiter = createRateLimiter({
  name: 'device-report',
  windowMs: 60_000,
  maxRequests: 120,
});

app.get('/api/health', async (_req: Request, res: Response) => {
  const pg = await checkPostgisStatus();
  res.json({
    ok: pg.databaseConnected,
    database: pg.databaseConnected ? 'connected' : 'unavailable',
    postgis: pg.postgisEnabled ? 'enabled' : 'disabled',
    wsClients: getConnectedWsCount(),
    uptimeSec: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/platform/overview', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.dbUser!;
    const overview = await getPlatformOverview(user.id, user.role === 'admin');
    res.json({ overview });
  } catch {
    res.status(500).json({ error: 'Failed to load platform overview.' });
  }
});

app.get('/api/platform/organization', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const org = await getOrCreateDefaultOrg(req.dbUser!.id, req.dbUser!.email);
    res.json({ organization: { ...org, createdAt: org.createdAt.toISOString() } });
  } catch {
    res.status(500).json({ error: 'Failed to load organization settings.' });
  }
});

app.patch('/api/platform/organization', requireAuth, async (req: AuthRequest, res: Response) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(80).optional(),
    retentionDays: z.number().int().min(1).max(365).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid organization settings.' });
    return;
  }
  try {
    await getOrCreateDefaultOrg(req.dbUser!.id, req.dbUser!.email);
    const updated = await updateOrganizationSettings(req.dbUser!.id, parsed.data);
    if (!updated) {
      res.status(404).json({ error: 'Organization not found.' });
      return;
    }
    res.json({ organization: { ...updated, createdAt: updated.createdAt.toISOString() } });
  } catch {
    res.status(500).json({ error: 'Failed to update organization settings.' });
  }
});

app.post('/api/platform/retention/purge', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.dbUser!;
    const result = await purgeExpiredLocations(user.id, user.role === 'admin' && req.query['scope'] === 'all');
    void logSecurityEvent({
      userId: user.id,
      eventType: 'retention_purge',
      severity: 'info',
      summary: `Purged ${result.deviceLocationsDeleted} device records and ${result.userHistoryDeleted} user history points older than ${result.retentionDays}d.`,
      actorLabel: maskEmail(user.email),
      ipMasked: req.ipMasked ?? 'Hidden',
    });
    res.json({ ok: true, ...result });
  } catch {
    res.status(500).json({ error: 'Failed to enforce location retention policy.' });
  }
});

// Registered Devices (explicit consent required)
app.get('/api/devices', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.dbUser!;
    const devices = await listDevicesForUser(user.id, user.role === 'admin' && req.query['scope'] === 'all');
    res.json({ devices });
  } catch {
    res.status(500).json({ error: 'Failed to load registered devices.' });
  }
});

const registerDeviceSchema = z.object({
  name: z.string().trim().min(2).max(80),
  category: z.enum(['android', 'ios', 'web', 'enterprise']),
  platform: z.string().trim().min(2).max(50).optional(),
  groupName: z.string().trim().max(40).optional(),
  tags: z.union([z.array(z.string().trim().max(24)).max(8), z.string().max(220)]).optional(),
  consentConfirmed: z.literal(true),
  consentText: z.string().trim().min(10).max(320).optional(),
  permissionStatus: z.enum(['granted', 'approximate', 'prompt']).optional(),
});

app.post('/api/devices/register', requireAuth, async (req: AuthRequest, res: Response) => {
  const parsed = registerDeviceSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Device name, valid category, and explicit location consent confirmation are required.',
    });
    return;
  }
  try {
    const user = req.dbUser!;
    const defaultConsent =
      'Authorized owner explicitly confirmed device enrollment and voluntary location permission sharing.';
    const result = await registerAuthorizedDevice({
      userId: user.id,
      email: user.email,
      name: parsed.data.name,
      category: parsed.data.category,
      platform: parsed.data.platform || parsed.data.category.toUpperCase(),
      groupName: parsed.data.groupName,
      tags: parsed.data.tags,
      consentText: parsed.data.consentText || defaultConsent,
      permissionStatus: parsed.data.permissionStatus ?? 'granted',
    });

    void logSecurityEvent({
      userId: user.id,
      eventType: 'device_registered',
      severity: 'info',
      summary: `Registered authorized device ${result.device.deviceUid} (${result.device.category}).`,
      actorLabel: maskEmail(user.email),
      ipMasked: req.ipMasked ?? 'Hidden',
    });
    broadcastToUser(user.id, { type: 'device:registered', data: result.device });
    res.status(201).json(result);
  } catch {
    res.status(500).json({ error: 'Failed to register authorized device.' });
  }
});

const deviceMetaSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  groupName: z.string().trim().max(40).optional(),
  tags: z.union([z.array(z.string().trim().max(24)).max(8), z.string().max(220)]).optional(),
});

app.patch('/api/devices/:id/meta', requireAuth, async (req: AuthRequest, res: Response) => {
  const deviceId = Number(req.params['id']);
  if (!Number.isInteger(deviceId) || deviceId <= 0) {
    res.status(400).json({ error: 'Invalid device id.' });
    return;
  }
  const parsed = deviceMetaSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid device label, group, or tags.' });
    return;
  }
  try {
    const user = req.dbUser!;
    const updated = await updateDeviceMetadata(user.id, deviceId, parsed.data, user.role === 'admin');
    if (!updated) {
      res.status(404).json({ error: 'Device not found.' });
      return;
    }
    broadcastToUser(updated.ownerUserId, { type: 'device:updated', data: updated });
    res.json({ device: updated });
  } catch {
    res.status(500).json({ error: 'Failed to update device metadata.' });
  }
});

app.post('/api/devices/:id/revoke', requireAuth, async (req: AuthRequest, res: Response) => {
  const deviceId = Number(req.params['id']);
  if (!Number.isInteger(deviceId) || deviceId <= 0) {
    res.status(400).json({ error: 'Invalid device id.' });
    return;
  }
  try {
    const user = req.dbUser!;
    const revoked = await revokeRegisteredDevice(user.id, deviceId, user.role === 'admin');
    if (!revoked) {
      res.status(404).json({ error: 'Device not found.' });
      return;
    }
    void logSecurityEvent({
      userId: user.id,
      eventType: 'device_revoked',
      severity: 'warning',
      summary: `Revoked authorization for device ${revoked.deviceUid}.`,
      actorLabel: maskEmail(user.email),
      ipMasked: req.ipMasked ?? 'Hidden',
    });
    broadcastToUser(revoked.ownerUserId, { type: 'device:revoked', data: revoked });
    res.json({ device: revoked });
  } catch {
    res.status(500).json({ error: 'Failed to revoke device.' });
  }
});

app.post('/api/devices/:id/rotate-token', requireAuth, async (req: AuthRequest, res: Response) => {
  const deviceId = Number(req.params['id']);
  if (!Number.isInteger(deviceId) || deviceId <= 0) {
    res.status(400).json({ error: 'Invalid device id.' });
    return;
  }
  try {
    const user = req.dbUser!;
    const rotated = await rotateDeviceToken(user.id, deviceId, user.role === 'admin');
    if (!rotated) {
      res.status(404).json({ error: 'Active device not found.' });
      return;
    }
    void logSecurityEvent({
      userId: user.id,
      eventType: 'device_token_rotated',
      severity: 'info',
      summary: `Rotated reporting token for device ${rotated.device.deviceUid}.`,
      actorLabel: maskEmail(user.email),
      ipMasked: req.ipMasked ?? 'Hidden',
    });
    res.json(rotated);
  } catch {
    res.status(500).json({ error: 'Failed to rotate device token.' });
  }
});

app.post('/api/devices/:id/pair-code', requireAuth, async (req: AuthRequest, res: Response) => {
  const deviceId = Number(req.params['id']);
  if (!Number.isInteger(deviceId) || deviceId <= 0) {
    res.status(400).json({ error: 'Invalid device id.' });
    return;
  }
  try {
    const user = req.dbUser!;
    const created = await createDevicePairingCode(user.id, deviceId, user.role === 'admin');
    if (!created) {
      res.status(404).json({ error: 'Active device not found.' });
      return;
    }
    void logSecurityEvent({
      userId: user.id,
      eventType: 'device_pairing_created',
      severity: 'info',
      summary: `Generated single-use QR pairing code for device ${created.device.deviceUid}.`,
      actorLabel: maskEmail(user.email),
      ipMasked: req.ipMasked ?? 'Hidden',
    });
    res.status(201).json({
      code: created.code,
      expiresAt: created.expiresAt,
      deviceId: created.device.id,
      deviceName: created.device.name,
      deviceUid: created.device.deviceUid,
    });
  } catch {
    res.status(500).json({ error: 'Failed to create device pairing code.' });
  }
});

const pairRedeemSchema = z.object({
  code: z.string().trim().min(20).max(128),
});

app.post('/api/devices/pair/redeem', deviceReportLimiter, async (req: Request, res: Response) => {
  const parsed = pairRedeemSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid pairing code format.' });
    return;
  }
  try {
    const result = await redeemDevicePairingCode(parsed.data.code);
    if (!result) {
      res.status(401).json({ error: 'Pairing code is invalid, expired, or already used.' });
      return;
    }
    void logSecurityEvent({
      userId: result.ownerUserId,
      eventType: 'device_pairing_redeemed',
      severity: 'info',
      summary: `Paired device ${result.deviceUid} via single-use QR code.`,
      actorLabel: 'QR Pairing',
      ipMasked: maskIp(getClientIp(req)),
    });
    broadcastToUser(result.ownerUserId, {
      type: 'device:updated',
      data: result.device,
    });
    res.json({
      deviceName: result.deviceName,
      deviceUid: result.deviceUid,
      category: result.category,
      platform: result.platform,
      deviceToken: result.deviceToken,
    });
  } catch {
    res.status(500).json({ error: 'Failed to redeem pairing code.' });
  }
});

const createShareLinkSchema = z.object({
  label: z.string().trim().max(80).optional(),
  expiresInHours: z.number().int().min(1).max(168).default(24),
  includeTrail: z.boolean().default(true),
});

app.get('/api/devices/:id/share-links', requireAuth, async (req: AuthRequest, res: Response) => {
  const deviceId = Number(req.params['id']);
  if (!Number.isInteger(deviceId) || deviceId <= 0) {
    res.status(400).json({ error: 'Invalid device id.' });
    return;
  }
  try {
    const user = req.dbUser!;
    const links = await listDeviceShareLinks(user.id, deviceId, user.role === 'admin');
    if (links === null) {
      res.status(404).json({ error: 'Device not found.' });
      return;
    }
    res.json({ shareLinks: links });
  } catch {
    res.status(500).json({ error: 'Failed to load share links.' });
  }
});

app.post('/api/devices/:id/share-links', requireAuth, async (req: AuthRequest, res: Response) => {
  const deviceId = Number(req.params['id']);
  if (!Number.isInteger(deviceId) || deviceId <= 0) {
    res.status(400).json({ error: 'Invalid device id.' });
    return;
  }
  const parsed = createShareLinkSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid share link settings.' });
    return;
  }
  try {
    const user = req.dbUser!;
    const created = await createDeviceShareLink(user.id, deviceId, parsed.data, user.role === 'admin');
    if (!created) {
      res.status(404).json({ error: 'Active device not found.' });
      return;
    }
    void logSecurityEvent({
      userId: user.id,
      eventType: 'device_share_link_created',
      severity: 'info',
      summary: `Created expiring share link (${parsed.data.expiresInHours}h) for device ${created.deviceUid}.`,
      actorLabel: maskEmail(user.email),
      ipMasked: req.ipMasked ?? 'Hidden',
    });
    res.status(201).json(created);
  } catch {
    res.status(500).json({ error: 'Failed to create share link.' });
  }
});

app.delete('/api/devices/share-links/:linkId', requireAuth, async (req: AuthRequest, res: Response) => {
  const linkId = Number(req.params['linkId']);
  if (!Number.isInteger(linkId) || linkId <= 0) {
    res.status(400).json({ error: 'Invalid share link id.' });
    return;
  }
  try {
    const user = req.dbUser!;
    const revoked = await revokeDeviceShareLink(user.id, linkId, user.role === 'admin');
    if (!revoked) {
      res.status(404).json({ error: 'Share link not found.' });
      return;
    }
    void logSecurityEvent({
      userId: user.id,
      eventType: 'device_share_link_revoked',
      severity: 'info',
      summary: `Revoked live share link #${linkId}.`,
      actorLabel: maskEmail(user.email),
      ipMasked: req.ipMasked ?? 'Hidden',
    });
    res.json({ ok: true, id: revoked.id });
  } catch {
    res.status(500).json({ error: 'Failed to revoke share link.' });
  }
});

app.get('/api/share-links/:token', deviceReportLimiter, async (req: Request, res: Response) => {
  const token = String(req.params['token'] ?? '').trim();
  try {
    const payload = await resolvePublicDeviceShareLink(token);
    if (!payload) {
      res.status(404).json({ error: 'This share link is invalid, expired, or has been revoked.' });
      return;
    }
    res.json(payload);
  } catch {
    res.status(500).json({ error: 'Failed to load shared device location.' });
  }
});

app.delete('/api/devices/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  const deviceId = Number(req.params['id']);
  if (!Number.isInteger(deviceId) || deviceId <= 0) {
    res.status(400).json({ error: 'Invalid device id.' });
    return;
  }
  try {
    const user = req.dbUser!;
    const deleted = await deleteRegisteredDevice(user.id, deviceId, user.role === 'admin');
    if (!deleted) {
      res.status(404).json({ error: 'Device not found.' });
      return;
    }
    void logSecurityEvent({
      userId: user.id,
      eventType: 'device_deleted',
      severity: 'warning',
      summary: `Deleted registered device #${deleted.id}.`,
      actorLabel: maskEmail(user.email),
      ipMasked: req.ipMasked ?? 'Hidden',
    });
    res.json({ ok: true, id: deleted.id });
  } catch {
    res.status(500).json({ error: 'Failed to delete device.' });
  }
});

app.post('/api/devices/:id/sharing', requireAuth, async (req: AuthRequest, res: Response) => {
  const deviceId = Number(req.params['id']);
  if (!Number.isInteger(deviceId) || deviceId <= 0) {
    res.status(400).json({ error: 'Invalid device id.' });
    return;
  }
  const schema = z.object({ enabled: z.boolean() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid sharing toggle payload.' });
    return;
  }
  try {
    const user = req.dbUser!;
    const updated = await setDeviceSharingEnabled(
      user.id,
      deviceId,
      parsed.data.enabled,
      user.role === 'admin',
    );
    if (!updated) {
      res.status(404).json({ error: 'Active device not found.' });
      return;
    }
    void logSecurityEvent({
      userId: user.id,
      eventType: parsed.data.enabled ? 'device_sharing_resumed' : 'device_sharing_paused',
      severity: 'info',
      summary: `${parsed.data.enabled ? 'Resumed' : 'Paused'} location sharing consent for device ${updated.deviceUid}.`,
      actorLabel: maskEmail(user.email),
      ipMasked: req.ipMasked ?? 'Hidden',
    });
    broadcastToUser(updated.ownerUserId, { type: 'device:updated', data: updated });
    res.json({ device: updated });
  } catch {
    res.status(500).json({ error: 'Failed to update device sharing state.' });
  }
});

app.get('/api/devices/:id/history', requireAuth, async (req: AuthRequest, res: Response) => {
  const deviceId = Number(req.params['id']);
  if (!Number.isInteger(deviceId) || deviceId <= 0) {
    res.status(400).json({ error: 'Invalid device id.' });
    return;
  }
  const hoursRaw = Number(req.query['hours']);
  const limitRaw = Number(req.query['limit']);
  const fromStr = typeof req.query['from'] === 'string' ? req.query['from'] : '';
  const toStr = typeof req.query['to'] === 'string' ? req.query['to'] : '';

  let from: Date | undefined;
  let to: Date | undefined;
  if (Number.isFinite(hoursRaw) && hoursRaw > 0 && hoursRaw <= 24 * 365) {
    from = new Date(Date.now() - hoursRaw * 3600_000);
  } else if (fromStr) {
    const parsedFrom = new Date(fromStr);
    if (Number.isFinite(parsedFrom.getTime())) from = parsedFrom;
  }
  if (toStr) {
    const parsedTo = new Date(toStr);
    if (Number.isFinite(parsedTo.getTime())) to = parsedTo;
  }
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(Math.round(limitRaw), 500) : 200;

  try {
    const user = req.dbUser!;
    const history = await listDeviceHistory(
      user.id,
      deviceId,
      { limit, from, to },
      user.role === 'admin',
    );
    if (history === null) {
      res.status(404).json({ error: 'Device not found.' });
      return;
    }
    res.json({ history });
  } catch {
    res.status(500).json({ error: 'Failed to load device location history.' });
  }
});

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

app.get('/api/devices/:id/export', requireAuth, async (req: AuthRequest, res: Response) => {
  const deviceId = Number(req.params['id']);
  if (!Number.isInteger(deviceId) || deviceId <= 0) {
    res.status(400).json({ error: 'Invalid device id.' });
    return;
  }
  const format = String(req.query['format'] || 'geojson').toLowerCase();
  if (!['geojson', 'kml', 'gpx'].includes(format)) {
    res.status(400).json({ error: 'Supported formats: geojson, kml, gpx.' });
    return;
  }
  const hoursRaw = Number(req.query['hours']);
  const from =
    Number.isFinite(hoursRaw) && hoursRaw > 0 && hoursRaw <= 24 * 365
      ? new Date(Date.now() - hoursRaw * 3600_000)
      : undefined;

  try {
    const user = req.dbUser!;
    const devices = await listDevicesForUser(user.id, user.role === 'admin');
    const dev = devices.find((d) => d.id === deviceId);
    if (!dev) {
      res.status(404).json({ error: 'Device not found.' });
      return;
    }
    const rows = await listDeviceHistory(user.id, deviceId, { limit: 500, from }, user.role === 'admin');
    if (rows === null) {
      res.status(404).json({ error: 'Device not found.' });
      return;
    }
    const ordered = [...rows].reverse();
    const safeName = dev.deviceUid.replace(/[^A-Za-z0-9_-]/g, '_');

    if (format === 'geojson') {
      const features: Array<Record<string, unknown>> = ordered.map((p) => ({
        type: 'Feature',
        properties: {
          deviceUid: dev.deviceUid,
          deviceName: dev.name,
          accuracyM: p.accuracyM,
          altitudeM: p.altitudeM,
          speedMps: p.speedMps,
          batteryPct: p.batteryPct,
          recordedAt: p.recordedAt,
        },
        geometry: { type: 'Point', coordinates: [p.lng, p.lat] },
      }));
      if (ordered.length >= 2) {
        features.unshift({
          type: 'Feature',
          properties: { deviceUid: dev.deviceUid, deviceName: dev.name, kind: 'track' },
          geometry: { type: 'LineString', coordinates: ordered.map((p) => [p.lng, p.lat]) },
        });
      }
      res.setHeader('Content-Type', 'application/geo+json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="omnivex-${safeName}.geojson"`);
      res.send(JSON.stringify({ type: 'FeatureCollection', features }, null, 2));
      return;
    }

    if (format === 'kml') {
      const coords = ordered.map((p) => `${p.lng},${p.lat},${p.altitudeM ?? 0}`).join(' ');
      const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${escapeXml(dev.name)} (${escapeXml(dev.deviceUid)})</name>
    <Placemark>
      <name>${escapeXml(dev.name)} Track</name>
      <LineString>
        <tessellate>1</tessellate>
        <coordinates>${coords}</coordinates>
      </LineString>
    </Placemark>
  </Document>
</kml>`;
      res.setHeader('Content-Type', 'application/vnd.google-earth.kml+xml; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="omnivex-${safeName}.kml"`);
      res.send(kml);
      return;
    }

    const trkpts = ordered
      .map(
        (p) =>
          `      <trkpt lat="${p.lat}" lon="${p.lng}">${p.altitudeM !== null ? `<ele>${p.altitudeM}</ele>` : ''}<time>${escapeXml(p.recordedAt)}</time></trkpt>`,
      )
      .join('\n');
    const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="OMNIVEX" xmlns="http://www.topografix.com/GPX/1/1">
  <trk>
    <name>${escapeXml(dev.name)} (${escapeXml(dev.deviceUid)})</name>
    <trkseg>
${trkpts}
    </trkseg>
  </trk>
</gpx>`;
    res.setHeader('Content-Type', 'application/gpx+xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="omnivex-${safeName}.gpx"`);
    res.send(gpx);
  } catch {
    res.status(500).json({ error: 'Failed to export device track.' });
  }
});

app.get('/api/devices/:id/permissions', requireAuth, async (req: AuthRequest, res: Response) => {
  const deviceId = Number(req.params['id']);
  if (!Number.isInteger(deviceId) || deviceId <= 0) {
    res.status(400).json({ error: 'Invalid device id.' });
    return;
  }
  try {
    const user = req.dbUser!;
    const permissions = await listDevicePermissions(user.id, deviceId, user.role === 'admin');
    if (permissions === null) {
      res.status(404).json({ error: 'Device not found.' });
      return;
    }
    res.json({ permissions });
  } catch {
    res.status(500).json({ error: 'Failed to load device permission records.' });
  }
});

// Secure device-authenticated location ingestion API (for Android/iOS/Web/Enterprise enrolled clients)
const deviceReportSchema = z.object({
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  accuracyM: z.number().finite().min(0).max(100_000).nullable().optional(),
  altitudeM: z.number().finite().min(-500).max(100_000).nullable().optional(),
  speedMps: z.number().finite().min(0).max(500).nullable().optional(),
  headingDeg: z.number().finite().min(0).max(360).nullable().optional(),
  batteryPct: z.number().finite().min(0).max(100).nullable().optional(),
  isCharging: z.boolean().nullable().optional(),
  permissionStatus: z.enum(['granted', 'approximate', 'prompt', 'denied']).optional(),
  timestamp: z.string().datetime().optional(),
  source: z.string().trim().max(32).optional(),
});

app.post('/api/devices/report', deviceReportLimiter, async (req: Request, res: Response) => {
  const deviceTokenHeader = req.headers['x-device-token'];
  const authHeader = req.headers.authorization;
  const rawToken =
    typeof deviceTokenHeader === 'string' && deviceTokenHeader.trim()
      ? deviceTokenHeader.trim()
      : authHeader?.startsWith('Bearer omx_dev_')
        ? authHeader.slice('Bearer '.length).trim()
        : '';

  if (!rawToken) {
    res.status(401).json({ error: 'Missing device authentication token.' });
    return;
  }

  const parsed = deviceReportSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid location telemetry payload.' });
    return;
  }

  let recordedAt = new Date();
  if (parsed.data.timestamp) {
    const dt = new Date(parsed.data.timestamp);
    const driftMs = dt.getTime() - Date.now();
    if (!Number.isFinite(dt.getTime()) || driftMs > 5 * 60_000 || driftMs < -24 * 60 * 60_000) {
      res.status(400).json({ error: 'Location timestamp is outside the valid window.' });
      return;
    }
    recordedAt = dt;
  }

  try {
    const device = await authenticateDeviceToken(rawToken);
    if (!device) {
      res.status(401).json({ error: 'Invalid or revoked device token.' });
      return;
    }
    if (parsed.data.permissionStatus === 'denied') {
      res.status(403).json({ error: 'Location permission is denied on this device.' });
      return;
    }

    const result = await ingestDeviceLocation(device, {
      lat: parsed.data.lat,
      lng: parsed.data.lng,
      accuracyM: parsed.data.accuracyM ?? null,
      altitudeM: parsed.data.altitudeM ?? null,
      speedMps: parsed.data.speedMps ?? null,
      headingDeg: parsed.data.headingDeg ?? null,
      batteryPct: parsed.data.batteryPct ?? null,
      isCharging: parsed.data.isCharging ?? null,
      permissionStatus: parsed.data.permissionStatus,
      source: parsed.data.source || 'device_api',
      recordedAt,
    });

    broadcastToUser(device.ownerUserId, { type: 'device:position', data: result.device });
    for (const ev of result.geofenceEvents) {
      broadcastToUser(device.ownerUserId, {
        type: 'geofence:event',
        data: {
          ...ev.event,
          zoneName: ev.zoneName,
          deviceName: result.device.name,
          deviceUid: result.device.deviceUid,
          triggeredAt: ev.event.triggeredAt.toISOString(),
        },
      });
      if (ev.alert) {
        broadcastToUser(device.ownerUserId, {
          type: 'alert:created',
          data: {
            ...ev.alert,
            deviceName: result.device.name,
            zoneName: ev.zoneName,
            createdAt: ev.alert.createdAt.toISOString(),
            acknowledgedAt: null,
          },
        });
        if (result.webhookUrl) {
          void dispatchAlertWebhook(result.webhookUrl, {
            event: ev.alert.alertType,
            severity: ev.alert.severity,
            title: ev.alert.title,
            message: ev.alert.message,
            deviceUid: result.device.deviceUid,
            timestamp: ev.alert.createdAt.toISOString(),
          });
        }
      }
    }

    for (const rAlert of result.ruleAlerts) {
      broadcastToUser(device.ownerUserId, {
        type: 'alert:created',
        data: {
          ...rAlert,
          deviceName: result.device.name,
          zoneName: null,
          createdAt: rAlert.createdAt.toISOString(),
          acknowledgedAt: null,
        },
      });
      if (result.webhookUrl) {
        void dispatchAlertWebhook(result.webhookUrl, {
          event: rAlert.alertType,
          severity: rAlert.severity,
          title: rAlert.title,
          message: rAlert.message,
          deviceUid: result.device.deviceUid,
          timestamp: rAlert.createdAt.toISOString(),
        });
      }
    }

    res.json({
      ok: true,
      deviceUid: result.device.deviceUid,
      recordedAt: result.location.recordedAt,
      geofenceTriggered: result.geofenceEvents.length,
    });
  } catch {
    res.status(500).json({ error: 'Failed to ingest device location.' });
  }
});

// Geofence Zones & Spatial Queries (PostGIS)
app.get('/api/geofences', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.dbUser!;
    const zones = await listGeofenceZonesForUser(user.id, user.role === 'admin' && req.query['scope'] === 'all');
    res.json({ zones });
  } catch {
    res.status(500).json({ error: 'Failed to load geofence zones.' });
  }
});

const createZoneSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(240).optional(),
  zoneType: z.enum(['circle', 'polygon']),
  centerLat: z.number().finite().min(-90).max(90),
  centerLng: z.number().finite().min(-180).max(180),
  radiusM: z.number().finite().min(25).max(250_000).nullable().optional(),
  geometryJson: z.string().max(50_000).nullable().optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  alertOnEnter: z.boolean().optional(),
  alertOnExit: z.boolean().optional(),
});

app.post('/api/geofences', requireAuth, async (req: AuthRequest, res: Response) => {
  const parsed = createZoneSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid geofence zone configuration.' });
    return;
  }
  if (parsed.data.zoneType === 'polygon') {
    if (!parsed.data.geometryJson) {
      res.status(400).json({ error: 'Polygon zones require valid GeoJSON geometry.' });
      return;
    }
    try {
      const geo = JSON.parse(parsed.data.geometryJson) as { type?: string; coordinates?: unknown };
      if (geo.type !== 'Polygon' || !Array.isArray(geo.coordinates)) {
        res.status(400).json({ error: 'Polygon geometry must be a GeoJSON Polygon.' });
        return;
      }
    } catch {
      res.status(400).json({ error: 'Polygon geometry is malformed JSON.' });
      return;
    }
  }
  try {
    const user = req.dbUser!;
    const zone = await createGeofenceZone({
      userId: user.id,
      email: user.email,
      ...parsed.data,
    });
    void logSecurityEvent({
      userId: user.id,
      eventType: 'geofence_created',
      severity: 'info',
      summary: `Created ${zone.zoneType} monitoring zone "${zone.name}".`,
      actorLabel: maskEmail(user.email),
      ipMasked: req.ipMasked ?? 'Hidden',
    });
    res.status(201).json({ zone });
  } catch {
    res.status(500).json({ error: 'Failed to create geofence zone.' });
  }
});

app.patch('/api/geofences/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  const zoneId = Number(req.params['id']);
  if (!Number.isInteger(zoneId) || zoneId <= 0) {
    res.status(400).json({ error: 'Invalid zone id.' });
    return;
  }
  const schema = z.object({
    name: z.string().trim().min(2).max(80).optional(),
    description: z.string().trim().max(240).optional(),
    radiusM: z.number().finite().min(25).max(250_000).optional(),
    alertOnEnter: z.boolean().optional(),
    alertOnExit: z.boolean().optional(),
    isActive: z.boolean().optional(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid geofence update.' });
    return;
  }
  try {
    const user = req.dbUser!;
    const zone = await updateGeofenceZone(user.id, zoneId, parsed.data, user.role === 'admin');
    if (!zone) {
      res.status(404).json({ error: 'Geofence zone not found.' });
      return;
    }
    res.json({ zone });
  } catch {
    res.status(500).json({ error: 'Failed to update geofence zone.' });
  }
});

app.delete('/api/geofences/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  const zoneId = Number(req.params['id']);
  if (!Number.isInteger(zoneId) || zoneId <= 0) {
    res.status(400).json({ error: 'Invalid zone id.' });
    return;
  }
  try {
    const user = req.dbUser!;
    const deleted = await deleteGeofenceZone(user.id, zoneId, user.role === 'admin');
    if (!deleted) {
      res.status(404).json({ error: 'Geofence zone not found.' });
      return;
    }
    res.json({ ok: true, id: deleted.id });
  } catch {
    res.status(500).json({ error: 'Failed to delete geofence zone.' });
  }
});

app.get('/api/geofences/events', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.dbUser!;
    const events = await listGeofenceEventsForUser(user.id, 80, user.role === 'admin' && req.query['scope'] === 'all');
    res.json({ events });
  } catch {
    res.status(500).json({ error: 'Failed to load geofence events.' });
  }
});

app.get('/api/geofences/:id/devices', requireAuth, async (req: AuthRequest, res: Response) => {
  const zoneId = Number(req.params['id']);
  if (!Number.isInteger(zoneId) || zoneId <= 0) {
    res.status(400).json({ error: 'Invalid zone id.' });
    return;
  }
  try {
    const user = req.dbUser!;
    const devices = await listDevicesInsideZone(user.id, zoneId, user.role === 'admin');
    if (devices === null) {
      res.status(404).json({ error: 'Geofence zone not found.' });
      return;
    }
    res.json({ devices });
  } catch {
    res.status(500).json({ error: 'Failed to query devices in zone.' });
  }
});

// Security & Geofence Alerts
app.get('/api/alerts', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.dbUser!;
    const alerts = await listAlertsForUser(user.id, 80, user.role === 'admin' && req.query['scope'] === 'all');
    res.json({ alerts });
  } catch {
    res.status(500).json({ error: 'Failed to load alerts.' });
  }
});

app.post('/api/alerts/ack-all', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const count = await acknowledgeAllAlerts(req.dbUser!.id);
    res.json({ ok: true, count });
  } catch {
    res.status(500).json({ error: 'Failed to acknowledge alerts.' });
  }
});

app.post('/api/alerts/:id/ack', requireAuth, async (req: AuthRequest, res: Response) => {
  const alertId = Number(req.params['id']);
  if (!Number.isInteger(alertId) || alertId <= 0) {
    res.status(400).json({ error: 'Invalid alert id.' });
    return;
  }
  try {
    const user = req.dbUser!;
    const updated = await acknowledgeAlert(user.id, alertId, user.role === 'admin');
    if (!updated) {
      res.status(404).json({ error: 'Alert not found.' });
      return;
    }
    broadcastToUser(updated.ownerUserId, {
      type: 'alert:acknowledged',
      data: { id: updated.id },
    });
    res.json({ ok: true, id: updated.id });
  } catch {
    res.status(500).json({ error: 'Failed to acknowledge alert.' });
  }
});

const alertWorkflowSchema = z.object({
  status: z.enum(['open', 'snoozed', 'resolved']),
  snoozeMinutes: z.number().int().min(5).max(1440).optional(),
  resolutionNote: z.string().trim().max(280).optional(),
});

app.patch('/api/alerts/:id/workflow', requireAuth, async (req: AuthRequest, res: Response) => {
  const alertId = Number(req.params['id']);
  if (!Number.isInteger(alertId) || alertId <= 0) {
    res.status(400).json({ error: 'Invalid alert id.' });
    return;
  }
  const parsed = alertWorkflowSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid alert workflow update.' });
    return;
  }
  try {
    const user = req.dbUser!;
    const updated = await updateAlertWorkflow(user.id, alertId, parsed.data, user.role === 'admin');
    if (!updated) {
      res.status(404).json({ error: 'Alert not found.' });
      return;
    }
    broadcastToUser(updated.ownerUserId, {
      type: 'alert:acknowledged',
      data: { id: updated.id, workflowStatus: updated.workflowStatus },
    });
    res.json({
      ok: true,
      id: updated.id,
      workflowStatus: updated.workflowStatus,
      snoozedUntil: updated.snoozedUntil ? updated.snoozedUntil.toISOString() : null,
      resolutionNote: updated.resolutionNote,
    });
  } catch {
    res.status(500).json({ error: 'Failed to update alert status.' });
  }
});

// Smart Alert Rules & Out-of-App HTTPS Webhooks
app.get('/api/alerts/rules', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const rules = await getOrCreateAlertRules(req.dbUser!.id, req.dbUser!.email);
    res.json({ rules });
  } catch {
    res.status(500).json({ error: 'Failed to load alert rules.' });
  }
});

app.patch('/api/alerts/rules', requireAuth, async (req: AuthRequest, res: Response) => {
  const schema = z.object({
    lowBatteryEnabled: z.boolean().optional(),
    lowBatteryPct: z.number().int().min(5).max(50).optional(),
    offlineEnabled: z.boolean().optional(),
    offlineMinutes: z.number().int().min(5).max(1440).optional(),
    speedEnabled: z.boolean().optional(),
    maxSpeedMps: z.number().finite().min(5).max(200).optional(),
    webhookEnabled: z.boolean().optional(),
    webhookUrl: z.string().trim().max(500).nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid alert rule settings.' });
    return;
  }
  if (parsed.data.webhookUrl) {
    const check = validateSafeWebhookUrl(parsed.data.webhookUrl);
    if (!check.ok) {
      res.status(400).json({ error: check.reason });
      return;
    }
  }
  try {
    const rules = await updateAlertRules(req.dbUser!.id, req.dbUser!.email, parsed.data);
    void logSecurityEvent({
      userId: req.dbUser!.id,
      eventType: 'alert_rules_updated',
      severity: 'info',
      summary: 'Updated smart alert thresholds and webhook settings.',
      actorLabel: maskEmail(req.dbUser!.email),
      ipMasked: req.ipMasked ?? 'Hidden',
    });
    res.json({ rules });
  } catch {
    res.status(500).json({ error: 'Failed to save alert rules.' });
  }
});

app.post('/api/alerts/rules/test-webhook', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const rules = await getOrCreateAlertRules(req.dbUser!.id, req.dbUser!.email);
    const candidate =
      typeof req.body?.webhookUrl === 'string' && req.body.webhookUrl.trim()
        ? req.body.webhookUrl.trim()
        : rules.webhookUrl || '';
    const check = validateSafeWebhookUrl(candidate);
    if (!check.ok) {
      res.status(400).json({ error: check.reason });
      return;
    }
    const result = await dispatchAlertWebhook(check.url, {
      event: 'test_alert',
      severity: 'info',
      title: 'OMNIVEX Webhook Verification',
      message: 'Test alert delivered from your OMNIVEX Alert Management console.',
      timestamp: new Date().toISOString(),
    });
    if (!result.ok) {
      res.status(502).json({
        error: result.error || `Webhook endpoint returned HTTP ${result.status ?? 'error'}.`,
      });
      return;
    }
    res.json({ ok: true, status: result.status });
  } catch {
    res.status(500).json({ error: 'Failed to test webhook.' });
  }
});

// Analytics & Activity Reports
app.get('/api/analytics', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.dbUser!;
    const analytics = await getPlatformAnalytics(user.id, user.role === 'admin' && req.query['scope'] === 'all');
    res.json({ analytics });
  } catch {
    res.status(500).json({ error: 'Failed to load location analytics.' });
  }
});

app.get('/api/reports/activity', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.dbUser!;
    const report = await generateActivityReport(user.id, user.role === 'admin' && req.query['scope'] === 'all');
    if (req.query['format'] === 'csv') {
      const header = 'event_id,device_uid,device_name,zone_name,event_type,lat,lng,distance_m,triggered_at\n';
      const rows = report.geofenceEvents
        .map((e) =>
          [
            e.id,
            JSON.stringify(e.deviceUid || ''),
            JSON.stringify(e.deviceName || ''),
            JSON.stringify(e.zoneName || ''),
            e.eventType,
            e.lat,
            e.lng,
            e.distanceM ?? '',
            e.triggeredAt,
          ].join(','),
        )
        .join('\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="omnivex-geofence-report.csv"');
      res.send(header + rows);
      return;
    }
    res.json(report);
  } catch {
    res.status(500).json({ error: 'Failed to generate activity report.' });
  }
});

// JSON 404 handler for unknown /api/* endpoints (never return SPA HTML)
app.all('/api/*', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// ---------------------------------------------------------------------------
// Mount Vite (dev) or static dist/ (prod) + WebSocket Hub
// ---------------------------------------------------------------------------
async function start() {
  if (process.env['NODE_ENV'] !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  attachWebSocketHub(httpServer);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`OMNIVEX server + WebSocket hub listening on http://0.0.0.0:${PORT}`);

    // Scheduled background retention cleanup (runs 60s after boot, then every 6h)
    const runRetentionSweep = async () => {
      try {
        const res = await purgeExpiredLocations(0, true);
        const total = res.deviceLocationsDeleted + res.userHistoryDeleted;
        if (total > 0) {
          await logSecurityEvent({
            userId: null,
            eventType: 'retention_auto_purge',
            severity: 'info',
            summary: `Scheduled retention sweep removed ${res.deviceLocationsDeleted} device points and ${res.userHistoryDeleted} user history points.`,
            actorLabel: 'scheduler',
            ipMasked: 'internal',
          });
        }
      } catch (err) {
        console.error('[retention] Scheduled purge failed:', err);
      }
    };
    setTimeout(() => void runRetentionSweep(), 60_000).unref();
    setInterval(() => void runRetentionSweep(), 6 * 3600_000).unref();

    // Scheduled offline/stale device alert evaluator (runs every 5m)
    const runOfflineSweep = async () => {
      try {
        const triggered = await evaluateOfflineDeviceAlerts();
        for (const item of triggered) {
          broadcastToUser(item.ownerUserId, {
            type: 'alert:created',
            data: {
              ...item.alert,
              deviceName: item.deviceName,
              zoneName: null,
              createdAt: item.alert.createdAt.toISOString(),
              acknowledgedAt: null,
            },
          });
          if (item.webhookUrl) {
            void dispatchAlertWebhook(item.webhookUrl, {
              event: item.alert.alertType,
              severity: item.alert.severity,
              title: item.alert.title,
              message: item.alert.message,
              timestamp: item.alert.createdAt.toISOString(),
            });
          }
        }
      } catch (err) {
        console.error('[alerts] Offline sweep failed:', err);
      }
    };
    setTimeout(() => void runOfflineSweep(), 90_000).unref();
    setInterval(() => void runOfflineSweep(), 5 * 60_000).unref();
  });
}

start().catch((err) => {
  console.error('Failed to start OMNIVEX server:', err);
  process.exit(1);
});
