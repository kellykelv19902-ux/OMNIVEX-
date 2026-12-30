import { authFetch } from './firebase.ts';
import type {
  AlertRulesRecord,
  DeviceCategory,
  DeviceLocationRecord,
  DevicePermissionRecord,
  DevicePermissionStatus,
  GeofenceEventRecord,
  GeofenceZoneRecord,
  OrganizationRecord,
  PlatformAnalytics,
  PlatformOverview,
  RegisteredDeviceRecord,
  SecurityAlertRecord,
} from '../types/geo.ts';

export async function fetchSystemHealth(): Promise<{
  ok: boolean;
  database: string;
  postgis: string;
  wsClients: number;
  uptimeSec: number;
}> {
  const resp = await fetch('/api/health');
  if (!resp.ok) {
    return { ok: false, database: 'unavailable', postgis: 'unknown', wsClients: 0, uptimeSec: 0 };
  }
  return resp.json();
}

export async function fetchPlatformOverview(): Promise<PlatformOverview> {
  const resp = await authFetch('/api/platform/overview');
  if (!resp.ok) throw new Error('Failed to load overview.');
  const data = (await resp.json()) as { overview: PlatformOverview };
  return data.overview;
}

export async function fetchOrganization(): Promise<OrganizationRecord> {
  const resp = await authFetch('/api/platform/organization');
  if (!resp.ok) throw new Error('Failed to load organization.');
  const data = (await resp.json()) as { organization: OrganizationRecord };
  return data.organization;
}

export async function updateOrganization(patch: {
  name?: string;
  retentionDays?: number;
}): Promise<OrganizationRecord> {
  const resp = await authFetch('/api/platform/organization', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  if (!resp.ok) throw new Error('Failed to update organization settings.');
  const data = (await resp.json()) as { organization: OrganizationRecord };
  return data.organization;
}

export async function purgeRetentionData(): Promise<{
  ok: boolean;
  retentionDays: number;
  deviceLocationsDeleted: number;
  userHistoryDeleted: number;
}> {
  const resp = await authFetch('/api/platform/retention/purge', { method: 'POST' });
  if (!resp.ok) throw new Error('Failed to enforce retention policy.');
  return resp.json();
}

export async function deleteMyAccount(): Promise<{ deleted: boolean }> {
  const resp = await authFetch('/api/me', {
    method: 'DELETE',
    body: JSON.stringify({ confirm: 'DELETE' }),
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to delete account.');
  }
  return resp.json();
}

export async function fetchRegisteredDevices(scopeAll = false): Promise<RegisteredDeviceRecord[]> {
  const resp = await authFetch(`/api/devices${scopeAll ? '?scope=all' : ''}`);
  if (!resp.ok) throw new Error('Failed to load devices.');
  const data = (await resp.json()) as { devices: RegisteredDeviceRecord[] };
  return data.devices ?? [];
}

export async function registerDevice(payload: {
  name: string;
  category: DeviceCategory;
  platform?: string;
  groupName?: string;
  tags?: string[] | string;
  consentConfirmed: true;
  consentText?: string;
  permissionStatus?: DevicePermissionStatus;
}): Promise<{ device: RegisteredDeviceRecord; deviceToken: string }> {
  const resp = await authFetch('/api/devices/register', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to register device.');
  }
  return resp.json();
}

export async function revokeDevice(deviceId: number): Promise<RegisteredDeviceRecord> {
  const resp = await authFetch(`/api/devices/${deviceId}/revoke`, { method: 'POST' });
  if (!resp.ok) throw new Error('Failed to revoke device.');
  const data = (await resp.json()) as { device: RegisteredDeviceRecord };
  return data.device;
}

export async function rotateDeviceCredential(
  deviceId: number,
): Promise<{ device: RegisteredDeviceRecord; deviceToken: string }> {
  const resp = await authFetch(`/api/devices/${deviceId}/rotate-token`, { method: 'POST' });
  if (!resp.ok) throw new Error('Failed to rotate device token.');
  return resp.json();
}

export async function deleteDeviceRecord(deviceId: number): Promise<void> {
  const resp = await authFetch(`/api/devices/${deviceId}`, { method: 'DELETE' });
  if (!resp.ok) throw new Error('Failed to delete device.');
}

export async function setDeviceSharing(
  deviceId: number,
  enabled: boolean,
): Promise<RegisteredDeviceRecord> {
  const resp = await authFetch(`/api/devices/${deviceId}/sharing`, {
    method: 'POST',
    body: JSON.stringify({ enabled }),
  });
  if (!resp.ok) throw new Error('Failed to update device sharing permission.');
  const data = (await resp.json()) as { device: RegisteredDeviceRecord };
  return data.device;
}

export async function updateDeviceMeta(
  deviceId: number,
  payload: { name?: string; groupName?: string; tags?: string[] | string },
): Promise<RegisteredDeviceRecord> {
  const resp = await authFetch(`/api/devices/${deviceId}/meta`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to update device group and tags.');
  }
  const data = (await resp.json()) as { device: RegisteredDeviceRecord };
  return data.device;
}

export async function fetchDeviceHistory(
  deviceId: number,
  options?: { hours?: number; limit?: number },
): Promise<DeviceLocationRecord[]> {
  const params = new URLSearchParams();
  if (options?.hours && options.hours > 0) params.set('hours', String(options.hours));
  if (options?.limit && options.limit > 0) params.set('limit', String(options.limit));
  const qs = params.toString();
  const resp = await authFetch(`/api/devices/${deviceId}/history${qs ? `?${qs}` : ''}`);
  if (!resp.ok) throw new Error('Failed to load device history.');
  const data = (await resp.json()) as { history: DeviceLocationRecord[] };
  return data.history ?? [];
}

export async function fetchDevicePermissions(deviceId: number): Promise<DevicePermissionRecord[]> {
  const resp = await authFetch(`/api/devices/${deviceId}/permissions`);
  if (!resp.ok) throw new Error('Failed to load device permissions.');
  const data = (await resp.json()) as { permissions: DevicePermissionRecord[] };
  return data.permissions ?? [];
}

export async function reportWithDeviceToken(
  deviceToken: string,
  payload: {
    lat: number;
    lng: number;
    accuracyM?: number | null;
    altitudeM?: number | null;
    speedMps?: number | null;
    headingDeg?: number | null;
    batteryPct?: number | null;
    isCharging?: boolean | null;
    permissionStatus?: DevicePermissionStatus;
    source?: string;
  },
): Promise<{ ok: boolean; deviceUid: string; recordedAt: string; geofenceTriggered: number }> {
  const resp = await fetch('/api/devices/report', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Device-Token': deviceToken,
    },
    body: JSON.stringify({
      ...payload,
      timestamp: new Date().toISOString(),
    }),
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to submit location report.');
  }
  return resp.json();
}

export async function createDevicePairCode(deviceId: number): Promise<{
  code: string;
  expiresAt: string;
  deviceId: number;
  deviceName: string;
  deviceUid: string;
}> {
  const resp = await authFetch(`/api/devices/${deviceId}/pair-code`, {
    method: 'POST',
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to generate pairing QR code.');
  }
  return resp.json();
}

export async function redeemDevicePairCode(code: string): Promise<{
  deviceName: string;
  deviceUid: string;
  category: string;
  platform: string;
  deviceToken: string;
}> {
  const resp = await fetch('/api/devices/pair/redeem', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Pairing code is invalid, expired, or already used.');
  }
  return resp.json();
}

export interface DeviceShareLinkRecord {
  id: number;
  deviceId: number;
  label: string;
  includeTrail: boolean;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
  active: boolean;
}

export interface PublicDeviceSharePayload {
  deviceName: string;
  category: string;
  label: string;
  sharingPaused: boolean;
  signalState: 'live' | 'delayed' | 'offline' | 'no_signal' | 'revoked';
  lat: number | null;
  lng: number | null;
  accuracyM: number | null;
  speedMps: number | null;
  batteryPct: number | null;
  lastReportedAt: string | null;
  expiresAt: string;
  includeTrail: boolean;
  trail: Array<{ lat: number; lng: number; recordedAt: string }>;
}

export async function fetchDeviceShareLinks(deviceId: number): Promise<DeviceShareLinkRecord[]> {
  const resp = await authFetch(`/api/devices/${deviceId}/share-links`);
  if (!resp.ok) throw new Error('Failed to load share links.');
  const data = (await resp.json()) as { shareLinks: DeviceShareLinkRecord[] };
  return data.shareLinks ?? [];
}

export async function createDeviceShareLink(
  deviceId: number,
  payload: { label?: string; expiresInHours: number; includeTrail: boolean },
): Promise<{ shareLink: DeviceShareLinkRecord; token: string; deviceUid: string; deviceName: string }> {
  const resp = await authFetch(`/api/devices/${deviceId}/share-links`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to create share link.');
  }
  return resp.json();
}

export async function revokeDeviceShareLink(linkId: number): Promise<void> {
  const resp = await authFetch(`/api/devices/share-links/${linkId}`, { method: 'DELETE' });
  if (!resp.ok) throw new Error('Failed to revoke share link.');
}

export async function fetchPublicShareLink(token: string): Promise<PublicDeviceSharePayload> {
  const resp = await fetch(`/api/share-links/${encodeURIComponent(token)}`);
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'This share link is invalid, expired, or has been revoked.');
  }
  return resp.json();
}

export async function fetchGeofenceZones(scopeAll = false): Promise<GeofenceZoneRecord[]> {
  const resp = await authFetch(`/api/geofences${scopeAll ? '?scope=all' : ''}`);
  if (!resp.ok) throw new Error('Failed to load geofence zones.');
  const data = (await resp.json()) as { zones: GeofenceZoneRecord[] };
  return data.zones ?? [];
}

export async function createZone(payload: {
  name: string;
  description?: string;
  zoneType: 'circle' | 'polygon';
  centerLat: number;
  centerLng: number;
  radiusM?: number | null;
  geometryJson?: string | null;
  color?: string;
  alertOnEnter?: boolean;
  alertOnExit?: boolean;
}): Promise<GeofenceZoneRecord> {
  const resp = await authFetch('/api/geofences', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to create geofence zone.');
  }
  const data = (await resp.json()) as { zone: GeofenceZoneRecord };
  return data.zone;
}

export async function toggleZoneActive(zoneId: number, isActive: boolean): Promise<GeofenceZoneRecord> {
  const resp = await authFetch(`/api/geofences/${zoneId}`, {
    method: 'PATCH',
    body: JSON.stringify({ isActive }),
  });
  if (!resp.ok) throw new Error('Failed to update zone.');
  const data = (await resp.json()) as { zone: GeofenceZoneRecord };
  return data.zone;
}

export async function deleteZone(zoneId: number): Promise<void> {
  const resp = await authFetch(`/api/geofences/${zoneId}`, { method: 'DELETE' });
  if (!resp.ok) throw new Error('Failed to delete zone.');
}

export async function fetchDevicesInZone(zoneId: number): Promise<RegisteredDeviceRecord[]> {
  const resp = await authFetch(`/api/geofences/${zoneId}/devices`);
  if (!resp.ok) throw new Error('Failed to load devices in zone.');
  const data = (await resp.json()) as { devices: RegisteredDeviceRecord[] };
  return data.devices ?? [];
}

export async function fetchGeofenceEvents(scopeAll = false): Promise<GeofenceEventRecord[]> {
  const resp = await authFetch(`/api/geofences/events${scopeAll ? '?scope=all' : ''}`);
  if (!resp.ok) throw new Error('Failed to load geofence events.');
  const data = (await resp.json()) as { events: GeofenceEventRecord[] };
  return data.events ?? [];
}

export async function fetchAlerts(scopeAll = false): Promise<SecurityAlertRecord[]> {
  const resp = await authFetch(`/api/alerts${scopeAll ? '?scope=all' : ''}`);
  if (!resp.ok) throw new Error('Failed to load alerts.');
  const data = (await resp.json()) as { alerts: SecurityAlertRecord[] };
  return data.alerts ?? [];
}

export async function ackAlert(alertId: number): Promise<void> {
  const resp = await authFetch(`/api/alerts/${alertId}/ack`, { method: 'POST' });
  if (!resp.ok) throw new Error('Failed to acknowledge alert.');
}

export async function updateAlertWorkflow(
  alertId: number,
  payload: {
    status: 'open' | 'snoozed' | 'resolved';
    snoozeMinutes?: number;
    resolutionNote?: string;
  },
): Promise<void> {
  const resp = await authFetch(`/api/alerts/${alertId}/workflow`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to update alert status.');
  }
}

export async function ackAllAlerts(): Promise<number> {
  const resp = await authFetch('/api/alerts/ack-all', { method: 'POST' });
  if (!resp.ok) throw new Error('Failed to acknowledge alerts.');
  const data = (await resp.json()) as { count: number };
  return data.count ?? 0;
}

export async function fetchAnalytics(scopeAll = false): Promise<PlatformAnalytics> {
  const resp = await authFetch(`/api/analytics${scopeAll ? '?scope=all' : ''}`);
  if (!resp.ok) throw new Error('Failed to load analytics.');
  const data = (await resp.json()) as { analytics: PlatformAnalytics };
  return data.analytics;
}

export async function downloadActivityReportCsv(): Promise<void> {
  const resp = await authFetch('/api/reports/activity?format=csv');
  if (!resp.ok) throw new Error('Failed to generate report.');
  const blob = await resp.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'omnivex-geofence-report.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function downloadDeviceTrack(
  deviceId: number,
  deviceUid: string,
  format: 'geojson' | 'kml' | 'gpx',
  hours?: number,
): Promise<void> {
  const params = new URLSearchParams({ format });
  if (hours && hours > 0) params.set('hours', String(hours));
  const resp = await authFetch(`/api/devices/${deviceId}/export?${params.toString()}`);
  if (!resp.ok) throw new Error('Failed to export device track.');
  const blob = await resp.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `omnivex-${deviceUid.replace(/[^A-Za-z0-9_-]/g, '_')}.${format}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function fetchAlertRules(): Promise<AlertRulesRecord> {
  const resp = await authFetch('/api/alerts/rules');
  if (!resp.ok) throw new Error('Failed to load alert rules.');
  const data = (await resp.json()) as { rules: AlertRulesRecord };
  return data.rules;
}

export async function saveAlertRules(
  patch: Partial<Omit<AlertRulesRecord, 'id' | 'ownerUserId' | 'organizationId' | 'updatedAt'>>,
): Promise<AlertRulesRecord> {
  const resp = await authFetch('/api/alerts/rules', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to save alert rules.');
  }
  const data = (await resp.json()) as { rules: AlertRulesRecord };
  return data.rules;
}

export async function testAlertWebhook(webhookUrl?: string): Promise<{ ok: boolean; status?: number }> {
  const resp = await authFetch('/api/alerts/rules/test-webhook', {
    method: 'POST',
    body: JSON.stringify({ webhookUrl }),
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Webhook test failed.');
  }
  return resp.json();
}
