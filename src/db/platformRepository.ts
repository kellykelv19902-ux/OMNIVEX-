import crypto from 'node:crypto';
import { and, desc, eq, gte, lt, lte, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  alertRules,
  deviceLocations,
  devicePairingCodes,
  devicePermissions,
  deviceShareLinks,
  geofenceEvents,
  geofenceZones,
  locationHistory,
  organizationMembers,
  organizations,
  registeredDevices,
  securityAlerts,
  users,
} from './schema.ts';
import type {
  DeviceCategory,
  DevicePermissionStatus,
  DeviceSignalState,
  PlatformAnalytics,
  PlatformOverview,
} from '../types/geo.ts';
import { getConnectedWsCount } from '../realtime/wsHub.ts';

function wrapError(label: string, err: unknown): never {
  console.error(`Platform DB error (${label}):`, err);
  throw new Error('Platform database operation failed.', { cause: err });
}

function hashDeviceToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function computeSignalState(
  status: string,
  lastReportedAt: Date | string | null | undefined,
): DeviceSignalState {
  if (status === 'revoked') return 'revoked';
  if (!lastReportedAt) return 'no_signal';
  const ts = lastReportedAt instanceof Date ? lastReportedAt.getTime() : new Date(lastReportedAt).getTime();
  if (!Number.isFinite(ts)) return 'no_signal';
  const ageMs = Date.now() - ts;
  if (ageMs <= 5 * 60_000) return 'live';
  if (ageMs <= 30 * 60_000) return 'delayed';
  return 'offline';
}

export function parseTagsList(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 8);
}

export function normalizeTagsInput(raw: string[] | string | null | undefined): string {
  const arr = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [];
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const item of arr) {
    const tag = String(item).trim().toLowerCase().slice(0, 24);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    cleaned.push(tag);
    if (cleaned.length >= 8) break;
  }
  return cleaned.join(',');
}

export function mapDeviceRow(row: typeof registeredDevices.$inferSelect) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    ownerUserId: row.ownerUserId,
    deviceUid: row.deviceUid,
    name: row.name,
    category: row.category as DeviceCategory,
    platform: row.platform,
    groupName: row.groupName ?? '',
    tags: parseTagsList(row.tags),
    consentGranted: row.consentGranted,
    consentRecordedAt: row.consentRecordedAt.toISOString(),
    permissionStatus: row.permissionStatus as DevicePermissionStatus,
    batteryPct: row.batteryPct,
    isCharging: row.isCharging,
    lastLat: row.lastLat,
    lastLng: row.lastLng,
    lastAccuracyM: row.lastAccuracyM,
    lastSpeedMps: row.lastSpeedMps,
    lastHeadingDeg: row.lastHeadingDeg,
    lastReportedAt: row.lastReportedAt ? row.lastReportedAt.toISOString() : null,
    status: row.status as 'active' | 'revoked',
    signalState: computeSignalState(row.status, row.lastReportedAt),
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Organizations
// ---------------------------------------------------------------------------
export async function getOrCreateDefaultOrg(userId: number, email: string) {
  try {
    const slug = `org-u${userId}`;
    const existing = await db
      .select()
      .from(organizations)
      .where(eq(organizations.slug, slug))
      .limit(1);
    if (existing[0]) return existing[0];

    const local = email.split('@')[0] || `workspace-${userId}`;
    const orgName = `${local.slice(0, 28)} Operations`;
    const inserted = await db
      .insert(organizations)
      .values({
        name: orgName,
        slug,
        ownerUserId: userId,
        retentionDays: 30,
      })
      .onConflictDoNothing({ target: organizations.slug })
      .returning();

    const org =
      inserted[0] ??
      (await db.select().from(organizations).where(eq(organizations.slug, slug)).limit(1))[0];
    if (!org) throw new Error('Unable to initialize organization workspace.');

    await db
      .insert(organizationMembers)
      .values({
        organizationId: org.id,
        userId,
        memberRole: 'owner',
      })
      .onConflictDoNothing();

    return org;
  } catch (err) {
    wrapError('getOrCreateDefaultOrg', err);
  }
}

export async function updateOrganizationSettings(
  userId: number,
  input: { name?: string; retentionDays?: number },
) {
  try {
    const [existing] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.ownerUserId, userId))
      .limit(1);
    if (!existing) return null;
    const patch: Partial<typeof organizations.$inferInsert> = {};
    if (input.name) patch.name = input.name.trim().slice(0, 80);
    if (typeof input.retentionDays === 'number') {
      patch.retentionDays = Math.max(1, Math.min(365, Math.round(input.retentionDays)));
    }
    const [updated] = await db
      .update(organizations)
      .set(patch)
      .where(eq(organizations.id, existing.id))
      .returning();
    return updated ?? existing;
  } catch (err) {
    wrapError('updateOrganizationSettings', err);
  }
}

// ---------------------------------------------------------------------------
// Authorized Devices & Explicit Consent Records
// ---------------------------------------------------------------------------
export async function listDevicesForUser(userId: number, includeAll = false) {
  try {
    const rows = includeAll
      ? await db.select().from(registeredDevices).orderBy(desc(registeredDevices.createdAt))
      : await db
          .select()
          .from(registeredDevices)
          .where(eq(registeredDevices.ownerUserId, userId))
          .orderBy(desc(registeredDevices.createdAt));
    return rows.map(mapDeviceRow);
  } catch (err) {
    wrapError('listDevicesForUser', err);
  }
}

export async function registerAuthorizedDevice(input: {
  userId: number;
  email: string;
  name: string;
  category: DeviceCategory;
  platform: string;
  groupName?: string;
  tags?: string[] | string;
  consentText: string;
  permissionStatus?: DevicePermissionStatus;
}) {
  try {
    const org = await getOrCreateDefaultOrg(input.userId, input.email);
    const deviceUid = `OMX-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
    const rawToken = `omx_dev_${crypto.randomBytes(24).toString('base64url')}`;
    const tokenHash = hashDeviceToken(rawToken);

    const [device] = await db
      .insert(registeredDevices)
      .values({
        organizationId: org.id,
        ownerUserId: input.userId,
        deviceUid,
        name: input.name.trim().slice(0, 80),
        category: input.category,
        platform: input.platform.trim().slice(0, 50),
        groupName: (input.groupName ?? '').trim().slice(0, 40),
        tags: normalizeTagsInput(input.tags),
        tokenHash,
        consentGranted: true,
        consentRecordedAt: new Date(),
        permissionStatus: input.permissionStatus ?? 'granted',
        status: 'active',
      })
      .returning();

    await db.insert(devicePermissions).values({
      deviceId: device.id,
      userId: input.userId,
      permissionType: 'location_sharing',
      granted: true,
      consentText: input.consentText.trim().slice(0, 320),
    });

    return {
      device: mapDeviceRow(device),
      deviceToken: rawToken,
    };
  } catch (err) {
    wrapError('registerAuthorizedDevice', err);
  }
}

export async function updateDeviceMetadata(
  userId: number,
  deviceId: number,
  patch: { name?: string; groupName?: string; tags?: string[] | string },
  isAdmin = false,
) {
  try {
    const whereClause = isAdmin
      ? eq(registeredDevices.id, deviceId)
      : and(eq(registeredDevices.id, deviceId), eq(registeredDevices.ownerUserId, userId));

    const updates: Partial<typeof registeredDevices.$inferInsert> = {};
    if (typeof patch.name === 'string' && patch.name.trim().length >= 2) {
      updates.name = patch.name.trim().slice(0, 80);
    }
    if (typeof patch.groupName === 'string') {
      updates.groupName = patch.groupName.trim().slice(0, 40);
    }
    if (patch.tags !== undefined) {
      updates.tags = normalizeTagsInput(patch.tags);
    }

    if (Object.keys(updates).length === 0) {
      const [existing] = await db.select().from(registeredDevices).where(whereClause).limit(1);
      return existing ? mapDeviceRow(existing) : null;
    }

    const [updated] = await db
      .update(registeredDevices)
      .set(updates)
      .where(whereClause)
      .returning();

    return updated ? mapDeviceRow(updated) : null;
  } catch (err) {
    wrapError('updateDeviceMetadata', err);
  }
}

export async function revokeRegisteredDevice(userId: number, deviceId: number, isAdmin = false) {
  try {
    const whereClause = isAdmin
      ? eq(registeredDevices.id, deviceId)
      : and(eq(registeredDevices.id, deviceId), eq(registeredDevices.ownerUserId, userId));

    const [updated] = await db
      .update(registeredDevices)
      .set({
        status: 'revoked',
        revokedAt: new Date(),
        consentGranted: false,
        permissionStatus: 'denied',
      })
      .where(whereClause)
      .returning();

    if (!updated) return null;

    await db.insert(devicePermissions).values({
      deviceId: updated.id,
      userId,
      permissionType: 'location_sharing',
      granted: false,
      consentText: 'Device access and location reporting authorization revoked by owner.',
    });

    return mapDeviceRow(updated);
  } catch (err) {
    wrapError('revokeRegisteredDevice', err);
  }
}

export async function rotateDeviceToken(userId: number, deviceId: number, isAdmin = false) {
  try {
    const rawToken = `omx_dev_${crypto.randomBytes(24).toString('base64url')}`;
    const tokenHash = hashDeviceToken(rawToken);
    const whereClause = isAdmin
      ? and(eq(registeredDevices.id, deviceId), eq(registeredDevices.status, 'active'))
      : and(
          eq(registeredDevices.id, deviceId),
          eq(registeredDevices.ownerUserId, userId),
          eq(registeredDevices.status, 'active'),
        );
    const [updated] = await db
      .update(registeredDevices)
      .set({ tokenHash })
      .where(whereClause)
      .returning();
    if (!updated) return null;
    return { device: mapDeviceRow(updated), deviceToken: rawToken };
  } catch (err) {
    wrapError('rotateDeviceToken', err);
  }
}

export async function deleteRegisteredDevice(userId: number, deviceId: number, isAdmin = false) {
  try {
    const whereClause = isAdmin
      ? eq(registeredDevices.id, deviceId)
      : and(eq(registeredDevices.id, deviceId), eq(registeredDevices.ownerUserId, userId));
    const [deleted] = await db
      .delete(registeredDevices)
      .where(whereClause)
      .returning({ id: registeredDevices.id, ownerUserId: registeredDevices.ownerUserId });
    return deleted ?? null;
  } catch (err) {
    wrapError('deleteRegisteredDevice', err);
  }
}

export async function setDeviceSharingEnabled(
  userId: number,
  deviceId: number,
  enabled: boolean,
  isAdmin = false,
) {
  try {
    const whereClause = isAdmin
      ? and(eq(registeredDevices.id, deviceId), eq(registeredDevices.status, 'active'))
      : and(
          eq(registeredDevices.id, deviceId),
          eq(registeredDevices.ownerUserId, userId),
          eq(registeredDevices.status, 'active'),
        );

    const [updated] = await db
      .update(registeredDevices)
      .set({
        consentGranted: enabled,
        consentRecordedAt: new Date(),
        permissionStatus: enabled ? 'granted' : 'denied',
      })
      .where(whereClause)
      .returning();

    if (!updated) return null;

    await db.insert(devicePermissions).values({
      deviceId: updated.id,
      userId,
      permissionType: 'location_sharing',
      granted: enabled,
      consentText: enabled
        ? 'Owner resumed explicit location sharing authorization.'
        : 'Owner paused location sharing; incoming reports are blocked until resumed.',
    });

    return mapDeviceRow(updated);
  } catch (err) {
    wrapError('setDeviceSharingEnabled', err);
  }
}

export async function listDeviceHistory(
  userId: number,
  deviceId: number,
  options: { limit?: number; from?: Date; to?: Date } = {},
  isAdmin = false,
) {
  try {
    const whereOwner = isAdmin
      ? eq(registeredDevices.id, deviceId)
      : and(eq(registeredDevices.id, deviceId), eq(registeredDevices.ownerUserId, userId));
    const [dev] = await db
      .select({ id: registeredDevices.id })
      .from(registeredDevices)
      .where(whereOwner)
      .limit(1);
    if (!dev) return null;

    const conditions = [eq(deviceLocations.deviceId, deviceId)];
    if (options.from) conditions.push(gte(deviceLocations.recordedAt, options.from));
    if (options.to) conditions.push(lte(deviceLocations.recordedAt, options.to));

    const limit = Math.max(1, Math.min(options.limit ?? 200, 500));
    const rows = await db
      .select()
      .from(deviceLocations)
      .where(and(...conditions))
      .orderBy(desc(deviceLocations.recordedAt))
      .limit(limit);
    return rows.map((r) => ({
      ...r,
      recordedAt: r.recordedAt.toISOString(),
    }));
  } catch (err) {
    wrapError('listDeviceHistory', err);
  }
}

export async function purgeExpiredLocations(userId: number, isAdmin = false) {
  try {
    const orgRows = isAdmin
      ? await db.select().from(organizations)
      : await db.select().from(organizations).where(eq(organizations.ownerUserId, userId));

    let totalDevicePointsDeleted = 0;
    let totalUserHistoryDeleted = 0;
    let appliedRetentionDays = 30;

    if (orgRows.length === 0) {
      const cutoff = new Date(Date.now() - 30 * 86_400_000);
      const userHist = await db
        .delete(locationHistory)
        .where(and(eq(locationHistory.userId, userId), lt(locationHistory.recordedAt, cutoff)))
        .returning({ id: locationHistory.id });
      const devLoc = await db
        .delete(deviceLocations)
        .where(and(eq(deviceLocations.userId, userId), lt(deviceLocations.recordedAt, cutoff)))
        .returning({ id: deviceLocations.id });
      return {
        retentionDays: 30,
        deviceLocationsDeleted: devLoc.length,
        userHistoryDeleted: userHist.length,
      };
    }

    for (const org of orgRows) {
      const days = Math.max(1, Math.min(365, org.retentionDays));
      if (org.ownerUserId === userId || isAdmin) {
        appliedRetentionDays = days;
      }
      const cutoff = new Date(Date.now() - days * 86_400_000);
      const deletedDev = await db
        .delete(deviceLocations)
        .where(and(eq(deviceLocations.userId, org.ownerUserId), lt(deviceLocations.recordedAt, cutoff)))
        .returning({ id: deviceLocations.id });
      const deletedHist = await db
        .delete(locationHistory)
        .where(and(eq(locationHistory.userId, org.ownerUserId), lt(locationHistory.recordedAt, cutoff)))
        .returning({ id: locationHistory.id });
      totalDevicePointsDeleted += deletedDev.length;
      totalUserHistoryDeleted += deletedHist.length;
    }

    return {
      retentionDays: appliedRetentionDays,
      deviceLocationsDeleted: totalDevicePointsDeleted,
      userHistoryDeleted: totalUserHistoryDeleted,
    };
  } catch (err) {
    wrapError('purgeExpiredLocations', err);
  }
}

export async function deleteUserAccountAndData(userId: number) {
  try {
    const [deleted] = await db
      .delete(users)
      .where(eq(users.id, userId))
      .returning({ id: users.id, email: users.email });
    return deleted ?? null;
  } catch (err) {
    wrapError('deleteUserAccountAndData', err);
  }
}

export async function listDevicePermissions(userId: number, deviceId: number, isAdmin = false) {
  try {
    const whereOwner = isAdmin
      ? eq(registeredDevices.id, deviceId)
      : and(eq(registeredDevices.id, deviceId), eq(registeredDevices.ownerUserId, userId));
    const [dev] = await db.select({ id: registeredDevices.id }).from(registeredDevices).where(whereOwner).limit(1);
    if (!dev) return null;
    const rows = await db
      .select()
      .from(devicePermissions)
      .where(eq(devicePermissions.deviceId, deviceId))
      .orderBy(desc(devicePermissions.recordedAt))
      .limit(50);
    return rows.map((r) => ({
      id: r.id,
      deviceId: r.deviceId,
      permissionType: r.permissionType,
      granted: r.granted,
      consentText: r.consentText,
      recordedAt: r.recordedAt.toISOString(),
    }));
  } catch (err) {
    wrapError('listDevicePermissions', err);
  }
}

export async function authenticateDeviceToken(rawToken: string) {
  try {
    const tokenHash = hashDeviceToken(rawToken);
    const [device] = await db
      .select()
      .from(registeredDevices)
      .where(eq(registeredDevices.tokenHash, tokenHash))
      .limit(1);
    if (!device || device.status !== 'active' || !device.consentGranted) return null;
    return device;
  } catch (err) {
    wrapError('authenticateDeviceToken', err);
  }
}

// ---------------------------------------------------------------------------
// PostGIS Geofence Evaluation + Location Ingestion
// ---------------------------------------------------------------------------
async function isPointInZonePostGIS(
  zone: typeof geofenceZones.$inferSelect,
  lat: number,
  lng: number,
): Promise<{ inside: boolean; distanceM: number | null }> {
  try {
    if (zone.zoneType === 'polygon' && zone.geometryJson) {
      const result = await db.execute(sql`
        SELECT
          ST_Covers(
            ST_SetSRID(ST_GeomFromGeoJSON(${zone.geometryJson}), 4326),
            ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)
          ) AS inside,
          ST_Distance(
            ST_SetSRID(ST_MakePoint(${zone.centerLng}, ${zone.centerLat}), 4326)::geography,
            ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography
          ) AS distance_m
      `);
      const row = (result.rows?.[0] ?? {}) as { inside?: boolean; distance_m?: number };
      return {
        inside: Boolean(row.inside),
        distanceM: typeof row.distance_m === 'number' ? Math.round(row.distance_m) : null,
      };
    }

    const radius = Math.max(25, Number(zone.radiusM ?? 500));
    const result = await db.execute(sql`
      SELECT
        ST_DWithin(
          ST_SetSRID(ST_MakePoint(${zone.centerLng}, ${zone.centerLat}), 4326)::geography,
          ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography,
          ${radius}
        ) AS inside,
        ST_Distance(
          ST_SetSRID(ST_MakePoint(${zone.centerLng}, ${zone.centerLat}), 4326)::geography,
          ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography
        ) AS distance_m
    `);
    const row = (result.rows?.[0] ?? {}) as { inside?: boolean; distance_m?: number };
    return {
      inside: Boolean(row.inside),
      distanceM: typeof row.distance_m === 'number' ? Math.round(row.distance_m) : null,
    };
  } catch (err) {
    console.error('PostGIS evaluation error:', err);
    return { inside: false, distanceM: null };
  }
}

export async function ingestDeviceLocation(
  device: typeof registeredDevices.$inferSelect,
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
    recordedAt?: Date;
  },
) {
  try {
    const prevLat = device.lastLat;
    const prevLng = device.lastLng;
    const timestamp = payload.recordedAt ?? new Date();

    const [updatedDevice] = await db
      .update(registeredDevices)
      .set({
        lastLat: payload.lat,
        lastLng: payload.lng,
        lastAccuracyM: payload.accuracyM ?? null,
        lastSpeedMps: payload.speedMps ?? null,
        lastHeadingDeg: payload.headingDeg ?? null,
        batteryPct:
          typeof payload.batteryPct === 'number'
            ? Math.max(0, Math.min(100, Math.round(payload.batteryPct)))
            : device.batteryPct,
        isCharging: typeof payload.isCharging === 'boolean' ? payload.isCharging : device.isCharging,
        permissionStatus: payload.permissionStatus ?? device.permissionStatus,
        lastReportedAt: timestamp,
      })
      .where(eq(registeredDevices.id, device.id))
      .returning();

    const [locRow] = await db
      .insert(deviceLocations)
      .values({
        deviceId: device.id,
        userId: device.ownerUserId,
        lat: payload.lat,
        lng: payload.lng,
        accuracyM: payload.accuracyM ?? null,
        altitudeM: payload.altitudeM ?? null,
        speedMps: payload.speedMps ?? null,
        headingDeg: payload.headingDeg ?? null,
        batteryPct:
          typeof payload.batteryPct === 'number'
            ? Math.max(0, Math.min(100, Math.round(payload.batteryPct)))
            : null,
        source: (payload.source || 'device_api').slice(0, 32),
        recordedAt: timestamp,
      })
      .returning();

    // Evaluate active geofence zones owned by this device's owner via PostGIS
    const activeZones = await db
      .select()
      .from(geofenceZones)
      .where(and(eq(geofenceZones.ownerUserId, device.ownerUserId), eq(geofenceZones.isActive, true)));

    const triggeredEvents: Array<{
      event: typeof geofenceEvents.$inferSelect;
      zoneName: string;
      alert: typeof securityAlerts.$inferSelect | null;
    }> = [];

    for (const zone of activeZones) {
      const nowState = await isPointInZonePostGIS(zone, payload.lat, payload.lng);
      const prevState =
        prevLat !== null && prevLng !== null
          ? await isPointInZonePostGIS(zone, prevLat, prevLng)
          : { inside: false, distanceM: null };

      let transition: 'enter' | 'exit' | null = null;
      if (!prevState.inside && nowState.inside && zone.alertOnEnter) {
        transition = 'enter';
      } else if (prevState.inside && !nowState.inside && zone.alertOnExit) {
        transition = 'exit';
      }

      if (transition) {
        const [ev] = await db
          .insert(geofenceEvents)
          .values({
            zoneId: zone.id,
            deviceId: device.id,
            ownerUserId: device.ownerUserId,
            eventType: transition,
            lat: payload.lat,
            lng: payload.lng,
            distanceM: nowState.distanceM,
            triggeredAt: timestamp,
          })
          .returning();

        const title =
          transition === 'enter'
            ? `${updatedDevice.name} entered ${zone.name}`
            : `${updatedDevice.name} exited ${zone.name}`;
        const message = `Authorized device ${updatedDevice.deviceUid} triggered a geofence ${transition.toUpperCase()} event at ${payload.lat.toFixed(4)}, ${payload.lng.toFixed(4)}.`;

        const [alert] = await db
          .insert(securityAlerts)
          .values({
            organizationId: device.organizationId,
            ownerUserId: device.ownerUserId,
            deviceId: device.id,
            zoneId: zone.id,
            alertType: transition === 'enter' ? 'geofence_enter' : 'geofence_exit',
            severity: transition === 'exit' ? 'warning' : 'info',
            title,
            message,
          })
          .returning();

        triggeredEvents.push({ event: ev, zoneName: zone.name, alert: alert ?? null });
      }
    }

    // Evaluate smart alert rules (low battery, speed threshold) with 60m cooldown
    const [rules] = await db
      .select()
      .from(alertRules)
      .where(eq(alertRules.ownerUserId, device.ownerUserId))
      .limit(1);

    const ruleAlerts: Array<typeof securityAlerts.$inferSelect> = [];
    const cooldownSince = new Date(Date.now() - 60 * 60_000);

    const maybeTriggerRuleAlert = async (
      alertType: 'low_battery' | 'speed_exceeded',
      severity: 'warning' | 'critical',
      title: string,
      message: string,
    ) => {
      const recent = await db
        .select({ id: securityAlerts.id })
        .from(securityAlerts)
        .where(
          and(
            eq(securityAlerts.deviceId, device.id),
            eq(securityAlerts.alertType, alertType),
            gte(securityAlerts.createdAt, cooldownSince),
          ),
        )
        .limit(1);
      if (recent.length > 0) return;

      const [alert] = await db
        .insert(securityAlerts)
        .values({
          organizationId: device.organizationId,
          ownerUserId: device.ownerUserId,
          deviceId: device.id,
          zoneId: null,
          alertType,
          severity,
          title,
          message,
        })
        .returning();
      if (alert) ruleAlerts.push(alert);
    };

    if (
      rules?.lowBatteryEnabled &&
      typeof updatedDevice.batteryPct === 'number' &&
      !updatedDevice.isCharging &&
      updatedDevice.batteryPct <= rules.lowBatteryPct
    ) {
      await maybeTriggerRuleAlert(
        'low_battery',
        updatedDevice.batteryPct <= 10 ? 'critical' : 'warning',
        `Low battery: ${updatedDevice.name} (${updatedDevice.batteryPct}%)`,
        `Authorized device ${updatedDevice.deviceUid} reported ${updatedDevice.batteryPct}% battery (threshold ${rules.lowBatteryPct}%).`,
      );
    }

    if (
      rules?.speedEnabled &&
      typeof payload.speedMps === 'number' &&
      payload.speedMps > rules.maxSpeedMps
    ) {
      const kmh = Math.round(payload.speedMps * 3.6);
      const limitKmh = Math.round(rules.maxSpeedMps * 3.6);
      await maybeTriggerRuleAlert(
        'speed_exceeded',
        'warning',
        `Speed alert: ${updatedDevice.name} (${kmh} km/h)`,
        `Authorized device ${updatedDevice.deviceUid} exceeded speed limit (${kmh} km/h > ${limitKmh} km/h).`,
      );
    }

    return {
      device: mapDeviceRow(updatedDevice),
      location: { ...locRow, recordedAt: locRow.recordedAt.toISOString() },
      geofenceEvents: triggeredEvents,
      ruleAlerts,
      webhookUrl: rules?.webhookEnabled && rules.webhookUrl ? rules.webhookUrl : null,
    };
  } catch (err) {
    wrapError('ingestDeviceLocation', err);
  }
}

// ---------------------------------------------------------------------------
// Smart Alert Rules & SSRF-Safe Outbound HTTPS Webhooks
// ---------------------------------------------------------------------------
export function validateSafeWebhookUrl(
  raw: string,
): { ok: true; url: string } | { ok: false; reason: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, reason: 'Webhook URL is empty.' };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'Invalid webhook URL syntax.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Webhook URL must use HTTPS.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^0\./.test(host)
  ) {
    return { ok: false, reason: 'Private, loopback, or internal webhook hosts are not permitted.' };
  }
  return { ok: true, url: parsed.toString() };
}

export async function dispatchAlertWebhook(
  rawUrl: string,
  payload: Record<string, unknown>,
): Promise<{ ok: boolean; status?: number; error?: string }> {
  const check = validateSafeWebhookUrl(rawUrl);
  if (!check.ok) return { ok: false, error: check.reason };
  try {
    const resp = await fetch(check.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'OMNIVEX-Alerts/1.0',
      },
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    return { ok: resp.ok, status: resp.status };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Webhook delivery failed.' };
  }
}

function mapAlertRulesRow(row: typeof alertRules.$inferSelect) {
  return {
    id: row.id,
    ownerUserId: row.ownerUserId,
    organizationId: row.organizationId,
    lowBatteryEnabled: row.lowBatteryEnabled,
    lowBatteryPct: row.lowBatteryPct,
    offlineEnabled: row.offlineEnabled,
    offlineMinutes: row.offlineMinutes,
    speedEnabled: row.speedEnabled,
    maxSpeedMps: row.maxSpeedMps,
    webhookEnabled: row.webhookEnabled,
    webhookUrl: row.webhookUrl,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getOrCreateAlertRules(userId: number, email: string) {
  try {
    const [existing] = await db
      .select()
      .from(alertRules)
      .where(eq(alertRules.ownerUserId, userId))
      .limit(1);
    if (existing) return mapAlertRulesRow(existing);

    const org = await getOrCreateDefaultOrg(userId, email);
    const inserted = await db
      .insert(alertRules)
      .values({
        ownerUserId: userId,
        organizationId: org.id,
      })
      .onConflictDoNothing({ target: alertRules.ownerUserId })
      .returning();
    const row =
      inserted[0] ??
      (await db.select().from(alertRules).where(eq(alertRules.ownerUserId, userId)).limit(1))[0];
    if (!row) throw new Error('Unable to initialize alert rules.');
    return mapAlertRulesRow(row);
  } catch (err) {
    wrapError('getOrCreateAlertRules', err);
  }
}

export async function updateAlertRules(
  userId: number,
  email: string,
  patch: {
    lowBatteryEnabled?: boolean;
    lowBatteryPct?: number;
    offlineEnabled?: boolean;
    offlineMinutes?: number;
    speedEnabled?: boolean;
    maxSpeedMps?: number;
    webhookEnabled?: boolean;
    webhookUrl?: string | null;
  },
) {
  try {
    const current = await getOrCreateAlertRules(userId, email);
    const updates: Partial<typeof alertRules.$inferInsert> = { updatedAt: new Date() };
    if (patch.lowBatteryEnabled !== undefined) updates.lowBatteryEnabled = patch.lowBatteryEnabled;
    if (patch.lowBatteryPct !== undefined) {
      updates.lowBatteryPct = Math.max(5, Math.min(50, Math.round(patch.lowBatteryPct)));
    }
    if (patch.offlineEnabled !== undefined) updates.offlineEnabled = patch.offlineEnabled;
    if (patch.offlineMinutes !== undefined) {
      updates.offlineMinutes = Math.max(5, Math.min(1440, Math.round(patch.offlineMinutes)));
    }
    if (patch.speedEnabled !== undefined) updates.speedEnabled = patch.speedEnabled;
    if (patch.maxSpeedMps !== undefined) {
      updates.maxSpeedMps = Math.max(5, Math.min(200, patch.maxSpeedMps));
    }
    if (patch.webhookEnabled !== undefined) updates.webhookEnabled = patch.webhookEnabled;
    if (patch.webhookUrl !== undefined) {
      updates.webhookUrl = patch.webhookUrl ? patch.webhookUrl.trim() : null;
    }

    const [updated] = await db
      .update(alertRules)
      .set(updates)
      .where(eq(alertRules.id, current.id))
      .returning();
    return mapAlertRulesRow(updated ?? { ...current, updatedAt: new Date() } as typeof alertRules.$inferSelect);
  } catch (err) {
    wrapError('updateAlertRules', err);
  }
}

export async function evaluateOfflineDeviceAlerts(): Promise<
  Array<{
    ownerUserId: number;
    alert: typeof securityAlerts.$inferSelect;
    deviceName: string;
    webhookUrl: string | null;
  }>
> {
  try {
    const ruleRows = await db
      .select()
      .from(alertRules)
      .where(eq(alertRules.offlineEnabled, true));
    const created: Array<{
      ownerUserId: number;
      alert: typeof securityAlerts.$inferSelect;
      deviceName: string;
      webhookUrl: string | null;
    }> = [];
    const cooldownSince = new Date(Date.now() - 60 * 60_000);

    for (const rule of ruleRows) {
      const staleBefore = new Date(Date.now() - rule.offlineMinutes * 60_000);
      const devices = await db
        .select()
        .from(registeredDevices)
        .where(
          and(
            eq(registeredDevices.ownerUserId, rule.ownerUserId),
            eq(registeredDevices.status, 'active'),
            eq(registeredDevices.consentGranted, true),
          ),
        );

      for (const dev of devices) {
        if (!dev.lastReportedAt || dev.lastReportedAt >= staleBefore) continue;
        const recent = await db
          .select({ id: securityAlerts.id })
          .from(securityAlerts)
          .where(
            and(
              eq(securityAlerts.deviceId, dev.id),
              eq(securityAlerts.alertType, 'device_offline'),
              gte(securityAlerts.createdAt, cooldownSince),
            ),
          )
          .limit(1);
        if (recent.length > 0) continue;

        const minsAgo = Math.round((Date.now() - dev.lastReportedAt.getTime()) / 60_000);
        const [alert] = await db
          .insert(securityAlerts)
          .values({
            organizationId: dev.organizationId,
            ownerUserId: dev.ownerUserId,
            deviceId: dev.id,
            zoneId: null,
            alertType: 'device_offline',
            severity: 'warning',
            title: `Device offline: ${dev.name}`,
            message: `Authorized device ${dev.deviceUid} has not reported for ${minsAgo}m (threshold ${rule.offlineMinutes}m).`,
          })
          .returning();
        if (alert) {
          created.push({
            ownerUserId: dev.ownerUserId,
            alert,
            deviceName: dev.name,
            webhookUrl: rule.webhookEnabled && rule.webhookUrl ? rule.webhookUrl : null,
          });
        }
      }
    }
    return created;
  } catch (err) {
    console.error('[alerts] Offline evaluation failed:', err);
    return [];
  }
}

// ---------------------------------------------------------------------------
// Geofence Zones & Events
// ---------------------------------------------------------------------------
export async function listGeofenceZonesForUser(userId: number, includeAll = false) {
  try {
    const zones = includeAll
      ? await db.select().from(geofenceZones).orderBy(desc(geofenceZones.createdAt))
      : await db
          .select()
          .from(geofenceZones)
          .where(eq(geofenceZones.ownerUserId, userId))
          .orderBy(desc(geofenceZones.createdAt));

    const devices = await listDevicesForUser(userId, includeAll);
    const activeLocated = devices.filter(
      (d) => d.status === 'active' && d.lastLat !== null && d.lastLng !== null,
    );

    const enriched = await Promise.all(
      zones.map(async (z) => {
        let devicesInsideCount = 0;
        for (const d of activeLocated) {
          const check = await isPointInZonePostGIS(z, d.lastLat!, d.lastLng!);
          if (check.inside) devicesInsideCount += 1;
        }
        return {
          ...z,
          devicesInsideCount,
          createdAt: z.createdAt.toISOString(),
        };
      }),
    );
    return enriched;
  } catch (err) {
    wrapError('listGeofenceZonesForUser', err);
  }
}

export async function createGeofenceZone(input: {
  userId: number;
  email: string;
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
}) {
  try {
    const org = await getOrCreateDefaultOrg(input.userId, input.email);
    const [zone] = await db
      .insert(geofenceZones)
      .values({
        organizationId: org.id,
        ownerUserId: input.userId,
        name: input.name.trim().slice(0, 80),
        description: (input.description ?? '').trim().slice(0, 240),
        zoneType: input.zoneType,
        centerLat: input.centerLat,
        centerLng: input.centerLng,
        radiusM: input.zoneType === 'circle' ? Math.max(25, Math.min(250_000, input.radiusM ?? 500)) : null,
        geometryJson: input.zoneType === 'polygon' ? (input.geometryJson ?? null) : null,
        color: input.color || '#3b82f6',
        alertOnEnter: input.alertOnEnter ?? true,
        alertOnExit: input.alertOnExit ?? true,
        isActive: true,
      })
      .returning();
    return { ...zone, devicesInsideCount: 0, createdAt: zone.createdAt.toISOString() };
  } catch (err) {
    wrapError('createGeofenceZone', err);
  }
}

export async function updateGeofenceZone(
  userId: number,
  zoneId: number,
  patch: {
    name?: string;
    description?: string;
    radiusM?: number;
    alertOnEnter?: boolean;
    alertOnExit?: boolean;
    isActive?: boolean;
    color?: string;
  },
  isAdmin = false,
) {
  try {
    const whereClause = isAdmin
      ? eq(geofenceZones.id, zoneId)
      : and(eq(geofenceZones.id, zoneId), eq(geofenceZones.ownerUserId, userId));
    const updates: Partial<typeof geofenceZones.$inferInsert> = {};
    if (patch.name !== undefined) updates.name = patch.name.trim().slice(0, 80);
    if (patch.description !== undefined) updates.description = patch.description.trim().slice(0, 240);
    if (patch.radiusM !== undefined) updates.radiusM = Math.max(25, Math.min(250_000, patch.radiusM));
    if (patch.alertOnEnter !== undefined) updates.alertOnEnter = patch.alertOnEnter;
    if (patch.alertOnExit !== undefined) updates.alertOnExit = patch.alertOnExit;
    if (patch.isActive !== undefined) updates.isActive = patch.isActive;
    if (patch.color !== undefined) updates.color = patch.color;

    const [updated] = await db
      .update(geofenceZones)
      .set(updates)
      .where(whereClause)
      .returning();
    if (!updated) return null;
    return { ...updated, createdAt: updated.createdAt.toISOString() };
  } catch (err) {
    wrapError('updateGeofenceZone', err);
  }
}

export async function deleteGeofenceZone(userId: number, zoneId: number, isAdmin = false) {
  try {
    const whereClause = isAdmin
      ? eq(geofenceZones.id, zoneId)
      : and(eq(geofenceZones.id, zoneId), eq(geofenceZones.ownerUserId, userId));
    const [deleted] = await db
      .delete(geofenceZones)
      .where(whereClause)
      .returning({ id: geofenceZones.id });
    return deleted ?? null;
  } catch (err) {
    wrapError('deleteGeofenceZone', err);
  }
}

export async function listDevicesInsideZone(userId: number, zoneId: number, isAdmin = false) {
  try {
    const whereClause = isAdmin
      ? eq(geofenceZones.id, zoneId)
      : and(eq(geofenceZones.id, zoneId), eq(geofenceZones.ownerUserId, userId));
    const [zone] = await db.select().from(geofenceZones).where(whereClause).limit(1);
    if (!zone) return null;

    const devices = await listDevicesForUser(zone.ownerUserId, false);
    const inside: ReturnType<typeof mapDeviceRow>[] = [];
    for (const d of devices) {
      if (d.status !== 'active' || d.lastLat === null || d.lastLng === null) continue;
      const check = await isPointInZonePostGIS(zone, d.lastLat, d.lastLng);
      if (check.inside) inside.push(d);
    }
    return inside;
  } catch (err) {
    wrapError('listDevicesInsideZone', err);
  }
}

export async function listGeofenceEventsForUser(userId: number, limit = 60, includeAll = false) {
  try {
    const query = db
      .select({
        id: geofenceEvents.id,
        zoneId: geofenceEvents.zoneId,
        zoneName: geofenceZones.name,
        deviceId: geofenceEvents.deviceId,
        deviceName: registeredDevices.name,
        deviceUid: registeredDevices.deviceUid,
        eventType: geofenceEvents.eventType,
        lat: geofenceEvents.lat,
        lng: geofenceEvents.lng,
        distanceM: geofenceEvents.distanceM,
        triggeredAt: geofenceEvents.triggeredAt,
      })
      .from(geofenceEvents)
      .leftJoin(geofenceZones, eq(geofenceEvents.zoneId, geofenceZones.id))
      .leftJoin(registeredDevices, eq(geofenceEvents.deviceId, registeredDevices.id));

    const rows = includeAll
      ? await query.orderBy(desc(geofenceEvents.triggeredAt)).limit(limit)
      : await query
          .where(eq(geofenceEvents.ownerUserId, userId))
          .orderBy(desc(geofenceEvents.triggeredAt))
          .limit(limit);

    return rows.map((r) => ({
      ...r,
      zoneName: r.zoneName ?? 'Removed Zone',
      deviceName: r.deviceName ?? 'Removed Device',
      deviceUid: r.deviceUid ?? '',
      eventType: r.eventType as 'enter' | 'exit',
      triggeredAt: r.triggeredAt.toISOString(),
    }));
  } catch (err) {
    wrapError('listGeofenceEventsForUser', err);
  }
}

// ---------------------------------------------------------------------------
// Alerts
// ---------------------------------------------------------------------------
export async function listAlertsForUser(userId: number, limit = 80, includeAll = false) {
  try {
    const query = db
      .select({
        id: securityAlerts.id,
        deviceId: securityAlerts.deviceId,
        deviceName: registeredDevices.name,
        zoneId: securityAlerts.zoneId,
        zoneName: geofenceZones.name,
        alertType: securityAlerts.alertType,
        severity: securityAlerts.severity,
        title: securityAlerts.title,
        message: securityAlerts.message,
        acknowledged: securityAlerts.acknowledged,
        acknowledgedAt: securityAlerts.acknowledgedAt,
        workflowStatus: securityAlerts.workflowStatus,
        snoozedUntil: securityAlerts.snoozedUntil,
        resolutionNote: securityAlerts.resolutionNote,
        createdAt: securityAlerts.createdAt,
      })
      .from(securityAlerts)
      .leftJoin(registeredDevices, eq(securityAlerts.deviceId, registeredDevices.id))
      .leftJoin(geofenceZones, eq(securityAlerts.zoneId, geofenceZones.id));

    const rows = includeAll
      ? await query.orderBy(desc(securityAlerts.createdAt)).limit(limit)
      : await query
          .where(eq(securityAlerts.ownerUserId, userId))
          .orderBy(desc(securityAlerts.createdAt))
          .limit(limit);

    const nowMs = Date.now();
    return rows.map((r) => {
      const snoozedExpired =
        r.workflowStatus === 'snoozed' && r.snoozedUntil && r.snoozedUntil.getTime() <= nowMs;
      const effectiveStatus = snoozedExpired
        ? 'open'
        : ((r.workflowStatus || (r.acknowledged ? 'resolved' : 'open')) as
            | 'open'
            | 'snoozed'
            | 'resolved');
      return {
        ...r,
        severity: r.severity as 'info' | 'warning' | 'critical',
        acknowledgedAt: r.acknowledgedAt ? r.acknowledgedAt.toISOString() : null,
        workflowStatus: effectiveStatus,
        snoozedUntil: snoozedExpired ? null : r.snoozedUntil ? r.snoozedUntil.toISOString() : null,
        resolutionNote: r.resolutionNote ?? '',
        createdAt: r.createdAt.toISOString(),
      };
    });
  } catch (err) {
    wrapError('listAlertsForUser', err);
  }
}

export async function acknowledgeAlert(userId: number, alertId: number, isAdmin = false) {
  try {
    const whereClause = isAdmin
      ? eq(securityAlerts.id, alertId)
      : and(eq(securityAlerts.id, alertId), eq(securityAlerts.ownerUserId, userId));
    const [updated] = await db
      .update(securityAlerts)
      .set({
        acknowledged: true,
        acknowledgedAt: new Date(),
        workflowStatus: 'resolved',
        snoozedUntil: null,
      })
      .where(whereClause)
      .returning();
    return updated ?? null;
  } catch (err) {
    wrapError('acknowledgeAlert', err);
  }
}

export async function acknowledgeAllAlerts(userId: number) {
  try {
    const rows = await db
      .update(securityAlerts)
      .set({
        acknowledged: true,
        acknowledgedAt: new Date(),
        workflowStatus: 'resolved',
        snoozedUntil: null,
      })
      .where(and(eq(securityAlerts.ownerUserId, userId), eq(securityAlerts.acknowledged, false)))
      .returning({ id: securityAlerts.id });
    return rows.length;
  } catch (err) {
    wrapError('acknowledgeAllAlerts', err);
  }
}

export async function updateAlertWorkflow(
  userId: number,
  alertId: number,
  patch: {
    status: 'open' | 'snoozed' | 'resolved';
    snoozeMinutes?: number;
    resolutionNote?: string;
  },
  isAdmin = false,
) {
  try {
    const whereClause = isAdmin
      ? eq(securityAlerts.id, alertId)
      : and(eq(securityAlerts.id, alertId), eq(securityAlerts.ownerUserId, userId));

    const now = new Date();
    const updates: Partial<typeof securityAlerts.$inferInsert> = {
      workflowStatus: patch.status,
    };

    if (patch.status === 'resolved') {
      updates.acknowledged = true;
      updates.acknowledgedAt = now;
      updates.snoozedUntil = null;
      if (typeof patch.resolutionNote === 'string') {
        updates.resolutionNote = patch.resolutionNote.trim().slice(0, 280);
      }
    } else if (patch.status === 'snoozed') {
      const mins = Math.max(5, Math.min(Math.round(patch.snoozeMinutes ?? 60), 1440));
      updates.acknowledged = false;
      updates.snoozedUntil = new Date(now.getTime() + mins * 60_000);
    } else {
      updates.acknowledged = false;
      updates.acknowledgedAt = null;
      updates.snoozedUntil = null;
    }

    const [updated] = await db
      .update(securityAlerts)
      .set(updates)
      .where(whereClause)
      .returning();

    return updated ?? null;
  } catch (err) {
    wrapError('updateAlertWorkflow', err);
  }
}

// ---------------------------------------------------------------------------
// Overview & Analytics
// ---------------------------------------------------------------------------
export async function checkPostgisStatus(): Promise<{ databaseConnected: boolean; postgisEnabled: boolean }> {
  try {
    const res = await db.execute(
      sql`SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'postgis') AS enabled`,
    );
    const row = (res.rows?.[0] ?? {}) as { enabled?: boolean };
    return { databaseConnected: true, postgisEnabled: Boolean(row.enabled) };
  } catch {
    return { databaseConnected: false, postgisEnabled: false };
  }
}

export async function getPlatformOverview(userId: number, isAdmin = false): Promise<PlatformOverview> {
  try {
    const devices = await listDevicesForUser(userId, isAdmin);
    const zones = await db
      .select({ id: geofenceZones.id })
      .from(geofenceZones)
      .where(
        isAdmin
          ? eq(geofenceZones.isActive, true)
          : and(eq(geofenceZones.ownerUserId, userId), eq(geofenceZones.isActive, true)),
      );

    const since24h = new Date(Date.now() - 24 * 60 * 60_000);
    const [alertRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(securityAlerts)
      .where(
        isAdmin
          ? eq(securityAlerts.acknowledged, false)
          : and(eq(securityAlerts.ownerUserId, userId), eq(securityAlerts.acknowledged, false)),
      );

    const [gfRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(geofenceEvents)
      .where(
        isAdmin
          ? gte(geofenceEvents.triggeredAt, since24h)
          : and(eq(geofenceEvents.ownerUserId, userId), gte(geofenceEvents.triggeredAt, since24h)),
      );

    const [repRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(deviceLocations)
      .where(
        isAdmin
          ? gte(deviceLocations.recordedAt, since24h)
          : and(eq(deviceLocations.userId, userId), gte(deviceLocations.recordedAt, since24h)),
      );

    const recentAlerts = await listAlertsForUser(userId, 6, isAdmin);
    const pgStatus = await checkPostgisStatus();

    const recentUpdates = devices
      .filter((d) => d.lastLat !== null && d.lastLng !== null && d.lastReportedAt !== null)
      .sort((a, b) => new Date(b.lastReportedAt!).getTime() - new Date(a.lastReportedAt!).getTime())
      .slice(0, 8)
      .map((d) => ({
        deviceId: d.id,
        deviceName: d.name,
        category: d.category,
        lat: d.lastLat!,
        lng: d.lastLng!,
        accuracyM: d.lastAccuracyM,
        batteryPct: d.batteryPct,
        signalState: d.signalState,
        recordedAt: d.lastReportedAt!,
      }));

    return {
      totalDevices: devices.length,
      activeDevices: devices.filter((d) => d.status === 'active').length,
      liveDevices: devices.filter((d) => d.signalState === 'live').length,
      delayedDevices: devices.filter((d) => d.signalState === 'delayed').length,
      offlineDevices: devices.filter((d) => d.signalState === 'offline').length,
      noSignalDevices: devices.filter((d) => d.signalState === 'no_signal').length,
      revokedDevices: devices.filter((d) => d.status === 'revoked').length,
      activeZones: zones.length,
      unacknowledgedAlerts: Number(alertRow?.count ?? 0),
      geofenceEvents24h: Number(gfRow?.count ?? 0),
      locationReports24h: Number(repRow?.count ?? 0),
      postgisEnabled: pgStatus.postgisEnabled,
      databaseConnected: pgStatus.databaseConnected,
      wsConnectedClients: getConnectedWsCount(),
      recentUpdates,
      recentAlerts,
    };
  } catch (err) {
    wrapError('getPlatformOverview', err);
  }
}

export async function getPlatformAnalytics(userId: number, isAdmin = false): Promise<PlatformAnalytics> {
  try {
    const since7d = new Date(Date.now() - 7 * 24 * 60 * 60_000);
    const since24h = new Date(Date.now() - 24 * 60 * 60_000);
    const devices = await listDevicesForUser(userId, isAdmin);
    const zones = await listGeofenceZonesForUser(userId, isAdmin);

    const locRows = await db
      .select({
        recordedAt: deviceLocations.recordedAt,
        accuracyM: deviceLocations.accuracyM,
        deviceId: deviceLocations.deviceId,
      })
      .from(deviceLocations)
      .where(
        isAdmin
          ? gte(deviceLocations.recordedAt, since7d)
          : and(eq(deviceLocations.userId, userId), gte(deviceLocations.recordedAt, since7d)),
      )
      .orderBy(desc(deviceLocations.recordedAt))
      .limit(2000);

    // 24h hourly buckets
    const hourBuckets = new Map<string, number>();
    for (let i = 23; i >= 0; i--) {
      const dt = new Date(Date.now() - i * 3600_000);
      const label = `${String(dt.getUTCHours()).padStart(2, '0')}:00`;
      hourBuckets.set(label, 0);
    }
    const reporting24h = new Set<number>();
    let accSum = 0;
    let accCount = 0;
    for (const r of locRows) {
      if (typeof r.accuracyM === 'number' && Number.isFinite(r.accuracyM)) {
        accSum += r.accuracyM;
        accCount += 1;
      }
      if (r.recordedAt >= since24h) {
        reporting24h.add(r.deviceId);
        const label = `${String(r.recordedAt.getUTCHours()).padStart(2, '0')}:00`;
        hourBuckets.set(label, (hourBuckets.get(label) ?? 0) + 1);
      }
    }

    const categoryMap = new Map<string, number>();
    for (const d of devices) {
      categoryMap.set(d.category, (categoryMap.get(d.category) ?? 0) + 1);
    }

    const gfRows = await db
      .select({
        eventType: geofenceEvents.eventType,
        triggeredAt: geofenceEvents.triggeredAt,
      })
      .from(geofenceEvents)
      .where(
        isAdmin
          ? gte(geofenceEvents.triggeredAt, since7d)
          : and(eq(geofenceEvents.ownerUserId, userId), gte(geofenceEvents.triggeredAt, since7d)),
      );

    const dayBuckets = new Map<string, { enter: number; exit: number }>();
    for (let i = 6; i >= 0; i--) {
      const dt = new Date(Date.now() - i * 86_400_000);
      const key = dt.toISOString().slice(5, 10);
      dayBuckets.set(key, { enter: 0, exit: 0 });
    }
    for (const r of gfRows) {
      const key = r.triggeredAt.toISOString().slice(5, 10);
      const bucket = dayBuckets.get(key) ?? { enter: 0, exit: 0 };
      if (r.eventType === 'enter') bucket.enter += 1;
      else bucket.exit += 1;
      dayBuckets.set(key, bucket);
    }

    return {
      hourlyReports: Array.from(hourBuckets.entries()).map(([hour, reports]) => ({ hour, reports })),
      categoryBreakdown: Array.from(categoryMap.entries()).map(([category, count]) => ({
        category,
        count,
      })),
      geofenceActivity: Array.from(dayBuckets.entries()).map(([day, val]) => ({
        day,
        enter: val.enter,
        exit: val.exit,
      })),
      zoneOccupancy: zones.map((z) => ({
        zoneId: z.id,
        zoneName: z.name,
        devicesInside: z.devicesInsideCount,
        radiusM: z.radiusM,
      })),
      summary: {
        totalReports7d: locRows.length,
        totalGeofenceEvents7d: gfRows.length,
        averageAccuracyM: accCount > 0 ? Math.round(accSum / accCount) : null,
        reportingDevices24h: reporting24h.size,
      },
    };
  } catch (err) {
    wrapError('getPlatformAnalytics', err);
  }
}

export async function generateActivityReport(userId: number, isAdmin = false) {
  try {
    const [devices, events, alerts] = await Promise.all([
      listDevicesForUser(userId, isAdmin),
      listGeofenceEventsForUser(userId, 200, isAdmin),
      listAlertsForUser(userId, 200, isAdmin),
    ]);
    return {
      generatedAt: new Date().toISOString(),
      deviceCount: devices.length,
      devices,
      geofenceEvents: events,
      alerts,
    };
  } catch (err) {
    wrapError('generateActivityReport', err);
  }
}

const PAIRING_CODE_TTL_MS = 10 * 60_000;

export async function createDevicePairingCode(userId: number, deviceId: number, isAdmin = false) {
  try {
    const whereClause = isAdmin
      ? and(eq(registeredDevices.id, deviceId), eq(registeredDevices.status, 'active'))
      : and(
          eq(registeredDevices.id, deviceId),
          eq(registeredDevices.ownerUserId, userId),
          eq(registeredDevices.status, 'active'),
        );
    const [dev] = await db
      .select()
      .from(registeredDevices)
      .where(whereClause)
      .limit(1);
    if (!dev) return null;

    // Clear stale pairing codes for this device so only the latest QR stays valid
    await db
      .delete(devicePairingCodes)
      .where(eq(devicePairingCodes.deviceId, dev.id));

    const rawCode = `omx_pair_${crypto.randomBytes(18).toString('base64url')}`;
    const codeHash = hashDeviceToken(rawCode);
    const expiresAt = new Date(Date.now() + PAIRING_CODE_TTL_MS);

    await db.insert(devicePairingCodes).values({
      deviceId: dev.id,
      ownerUserId: dev.ownerUserId,
      codeHash,
      expiresAt,
    });

    return {
      code: rawCode,
      expiresAt: expiresAt.toISOString(),
      device: mapDeviceRow(dev),
    };
  } catch (err) {
    wrapError('createDevicePairingCode', err);
  }
}

export async function redeemDevicePairingCode(rawCode: string) {
  try {
    if (!rawCode || !rawCode.startsWith('omx_pair_') || rawCode.length < 24 || rawCode.length > 128) {
      return null;
    }
    const codeHash = hashDeviceToken(rawCode);
    const now = new Date();

    // Atomic single-use redemption: only succeeds once and only before expiry
    const [consumed] = await db
      .update(devicePairingCodes)
      .set({ consumedAt: now })
      .where(
        and(
          eq(devicePairingCodes.codeHash, codeHash),
          sql`${devicePairingCodes.consumedAt} IS NULL`,
          sql`${devicePairingCodes.expiresAt} > ${now}`,
        ),
      )
      .returning();

    if (!consumed) return null;

    const newDeviceToken = `omx_dev_${crypto.randomBytes(24).toString('base64url')}`;
    const newTokenHash = hashDeviceToken(newDeviceToken);

    const [updated] = await db
      .update(registeredDevices)
      .set({
        tokenHash: newTokenHash,
        consentGranted: true,
        consentRecordedAt: now,
        permissionStatus: 'granted',
      })
      .where(
        and(
          eq(registeredDevices.id, consumed.deviceId),
          eq(registeredDevices.status, 'active'),
        ),
      )
      .returning();

    if (!updated) return null;

    await db.insert(devicePermissions).values({
      deviceId: updated.id,
      userId: updated.ownerUserId,
      permissionType: 'location_sharing',
      granted: true,
      consentText: 'Device paired via single-use QR code; fresh reporting credential issued.',
    });

    return {
      deviceId: updated.id,
      ownerUserId: updated.ownerUserId,
      deviceName: updated.name,
      deviceUid: updated.deviceUid,
      category: updated.category,
      platform: updated.platform,
      device: mapDeviceRow(updated),
      deviceToken: newDeviceToken,
    };
  } catch (err) {
    wrapError('redeemDevicePairingCode', err);
  }
}

export async function createDeviceShareLink(
  userId: number,
  deviceId: number,
  options: { label?: string; expiresInHours?: number; includeTrail?: boolean },
  isAdmin = false,
) {
  try {
    const whereClause = isAdmin
      ? and(eq(registeredDevices.id, deviceId), eq(registeredDevices.status, 'active'))
      : and(
          eq(registeredDevices.id, deviceId),
          eq(registeredDevices.ownerUserId, userId),
          eq(registeredDevices.status, 'active'),
        );
    const [dev] = await db
      .select()
      .from(registeredDevices)
      .where(whereClause)
      .limit(1);
    if (!dev) return null;

    const hours = Math.max(1, Math.min(Math.round(options.expiresInHours ?? 24), 168));
    const rawToken = `omx_shr_${crypto.randomBytes(24).toString('base64url')}`;
    const tokenHash = hashDeviceToken(rawToken);
    const expiresAt = new Date(Date.now() + hours * 3_600_000);
    const label = (options.label ?? '').trim().slice(0, 80);
    const includeTrail = options.includeTrail !== false;

    const [created] = await db
      .insert(deviceShareLinks)
      .values({
        deviceId: dev.id,
        ownerUserId: dev.ownerUserId,
        label,
        tokenHash,
        includeTrail,
        expiresAt,
      })
      .returning();

    return {
      shareLink: {
        id: created.id,
        deviceId: created.deviceId,
        label: created.label,
        includeTrail: created.includeTrail,
        expiresAt: created.expiresAt.toISOString(),
        revokedAt: null,
        createdAt: created.createdAt.toISOString(),
        active: true,
      },
      token: rawToken,
      deviceUid: dev.deviceUid,
      deviceName: dev.name,
    };
  } catch (err) {
    wrapError('createDeviceShareLink', err);
  }
}

export async function listDeviceShareLinks(userId: number, deviceId: number, isAdmin = false) {
  try {
    const whereOwner = isAdmin
      ? eq(registeredDevices.id, deviceId)
      : and(eq(registeredDevices.id, deviceId), eq(registeredDevices.ownerUserId, userId));
    const [dev] = await db
      .select({ id: registeredDevices.id })
      .from(registeredDevices)
      .where(whereOwner)
      .limit(1);
    if (!dev) return null;

    const nowMs = Date.now();
    const rows = await db
      .select({
        id: deviceShareLinks.id,
        deviceId: deviceShareLinks.deviceId,
        label: deviceShareLinks.label,
        includeTrail: deviceShareLinks.includeTrail,
        expiresAt: deviceShareLinks.expiresAt,
        revokedAt: deviceShareLinks.revokedAt,
        createdAt: deviceShareLinks.createdAt,
      })
      .from(deviceShareLinks)
      .where(eq(deviceShareLinks.deviceId, deviceId))
      .orderBy(desc(deviceShareLinks.createdAt))
      .limit(30);

    return rows.map((r) => ({
      id: r.id,
      deviceId: r.deviceId,
      label: r.label,
      includeTrail: r.includeTrail,
      expiresAt: r.expiresAt.toISOString(),
      revokedAt: r.revokedAt ? r.revokedAt.toISOString() : null,
      createdAt: r.createdAt.toISOString(),
      active: !r.revokedAt && r.expiresAt.getTime() > nowMs,
    }));
  } catch (err) {
    wrapError('listDeviceShareLinks', err);
  }
}

export async function revokeDeviceShareLink(userId: number, linkId: number, isAdmin = false) {
  try {
    const whereClause = isAdmin
      ? eq(deviceShareLinks.id, linkId)
      : and(eq(deviceShareLinks.id, linkId), eq(deviceShareLinks.ownerUserId, userId));
    const [updated] = await db
      .update(deviceShareLinks)
      .set({ revokedAt: new Date() })
      .where(whereClause)
      .returning({
        id: deviceShareLinks.id,
        deviceId: deviceShareLinks.deviceId,
        revokedAt: deviceShareLinks.revokedAt,
      });
    return updated ?? null;
  } catch (err) {
    wrapError('revokeDeviceShareLink', err);
  }
}

export async function resolvePublicDeviceShareLink(rawToken: string) {
  try {
    if (!rawToken || !rawToken.startsWith('omx_shr_') || rawToken.length < 24 || rawToken.length > 128) {
      return null;
    }
    const tokenHash = hashDeviceToken(rawToken);
    const now = new Date();

    const [link] = await db
      .select()
      .from(deviceShareLinks)
      .where(
        and(
          eq(deviceShareLinks.tokenHash, tokenHash),
          sql`${deviceShareLinks.revokedAt} IS NULL`,
          sql`${deviceShareLinks.expiresAt} > ${now}`,
        ),
      )
      .limit(1);

    if (!link) return null;

    const [dev] = await db
      .select()
      .from(registeredDevices)
      .where(and(eq(registeredDevices.id, link.deviceId), eq(registeredDevices.status, 'active')))
      .limit(1);

    if (!dev) return null;

    // Respect live consent/pause state immediately: never expose coordinates while sharing is paused
    if (!dev.consentGranted) {
      return {
        deviceName: dev.name,
        category: dev.category,
        label: link.label,
        sharingPaused: true,
        signalState: 'offline' as const,
        lat: null,
        lng: null,
        accuracyM: null,
        speedMps: null,
        batteryPct: null,
        lastReportedAt: null,
        expiresAt: link.expiresAt.toISOString(),
        includeTrail: link.includeTrail,
        trail: [],
      };
    }

    let trail: Array<{ lat: number; lng: number; recordedAt: string }> = [];
    if (link.includeTrail) {
      const since = new Date(Date.now() - 12 * 3_600_000);
      const pts = await db
        .select({
          lat: deviceLocations.lat,
          lng: deviceLocations.lng,
          recordedAt: deviceLocations.recordedAt,
        })
        .from(deviceLocations)
        .where(and(eq(deviceLocations.deviceId, dev.id), gte(deviceLocations.recordedAt, since)))
        .orderBy(desc(deviceLocations.recordedAt))
        .limit(80);
      trail = pts.reverse().map((p) => ({
        lat: p.lat,
        lng: p.lng,
        recordedAt: p.recordedAt.toISOString(),
      }));
    }

    return {
      deviceName: dev.name,
      category: dev.category,
      label: link.label,
      sharingPaused: false,
      signalState: computeSignalState(dev.status, dev.lastReportedAt),
      lat: dev.lastLat,
      lng: dev.lastLng,
      accuracyM: dev.lastAccuracyM,
      speedMps: dev.lastSpeedMps,
      batteryPct: dev.batteryPct,
      lastReportedAt: dev.lastReportedAt ? dev.lastReportedAt.toISOString() : null,
      expiresAt: link.expiresAt.toISOString(),
      includeTrail: link.includeTrail,
      trail,
    };
  } catch (err) {
    wrapError('resolvePublicDeviceShareLink', err);
  }
}
