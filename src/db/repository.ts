import { and, desc, eq, gte, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import crypto from 'node:crypto';
import { db } from './index.ts';
import {
  adminAuditLogs,
  apiUsageMetrics,
  customMarkers,
  locationHistory,
  locationShares,
  savedRoutes,
  securityEvents,
  userSessions,
  users,
} from './schema.ts';
import { getAdminAllowlist, maskEmail } from '../middleware/security.ts';

function wrapDbError(label: string, error: unknown): never {
  console.error(`Database error (${label}):`, error);
  throw new Error('Database operation failed. Please try again later.', { cause: error });
}

export async function getOrCreateUser(
  uid: string,
  email: string,
  displayName?: string | null,
  options?: { emailVerified?: boolean; mfaEnabled?: boolean },
) {
  try {
    const normalizedEmail = email.trim().toLowerCase();
    const allowAdmin =
      Boolean(options?.emailVerified) && getAdminAllowlist().has(normalizedEmail);

    const inserted = await db
      .insert(users)
      .values({
        uid,
        email: normalizedEmail,
        displayName: displayName ?? null,
        role: allowAdmin ? 'admin' : 'user',
        accountStatus: 'active',
        emailVerified: Boolean(options?.emailVerified),
        mfaEnabled: Boolean(options?.mfaEnabled),
        lastLoginAt: new Date(),
      })
      .onConflictDoNothing({ target: users.uid })
      .returning();

    if (inserted[0]) {
      return { user: inserted[0], isNew: true };
    }

    const existing = await db
      .select()
      .from(users)
      .where(eq(users.uid, uid))
      .limit(1);

    if (!existing[0]) {
      throw new Error('User record unavailable after conflict.');
    }

    const updates: Record<string, unknown> = {
      email: normalizedEmail,
      lastLoginAt: new Date(),
    };
    if (displayName) updates['displayName'] = displayName;
    if (options?.emailVerified !== undefined) updates['emailVerified'] = options.emailVerified;
    if (options?.mfaEnabled !== undefined) updates['mfaEnabled'] = options.mfaEnabled;
    if (allowAdmin && existing[0].role !== 'admin') updates['role'] = 'admin';

    const [updated] = await db
      .update(users)
      .set(updates)
      .where(eq(users.id, existing[0].id))
      .returning();
    return { user: updated, isNew: false };
  } catch (error) {
    wrapDbError('getOrCreateUser', error);
  }
}

export async function getUserByUid(uid: string) {
  try {
    const [row] = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    return row ?? null;
  } catch (error) {
    wrapDbError('getUserByUid', error);
  }
}

export async function listMarkersForUser(userId: number) {
  try {
    return await db
      .select()
      .from(customMarkers)
      .where(eq(customMarkers.userId, userId))
      .orderBy(desc(customMarkers.createdAt));
  } catch (error) {
    wrapDbError('listMarkersForUser', error);
  }
}

export async function createMarkerForUser(
  userId: number,
  input: {
    title: string;
    description?: string;
    category: string;
    lat: number;
    lng: number;
    elevationM?: number | null;
    color?: string;
  },
) {
  try {
    const [row] = await db
      .insert(customMarkers)
      .values({
        userId,
        title: input.title,
        description: input.description ?? '',
        category: input.category,
        lat: input.lat,
        lng: input.lng,
        elevationM: input.elevationM ?? null,
        color: input.color ?? '#0ea5e9',
      })
      .returning();
    return row;
  } catch (error) {
    wrapDbError('createMarkerForUser', error);
  }
}

export async function deleteMarkerForUser(userId: number, markerId: number) {
  try {
    const [deleted] = await db
      .delete(customMarkers)
      .where(and(eq(customMarkers.id, markerId), eq(customMarkers.userId, userId)))
      .returning({ id: customMarkers.id });
    return deleted ?? null;
  } catch (error) {
    wrapDbError('deleteMarkerForUser', error);
  }
}

export async function updateUserLocation(
  userId: number,
  input: {
    lat: number;
    lng: number;
    accuracyM?: number | null;
    heading?: number | null;
    speedMps?: number | null;
  },
) {
  try {
    const [row] = await db
      .update(users)
      .set({
        lastLat: input.lat,
        lastLng: input.lng,
        lastAccuracyM: input.accuracyM ?? null,
        lastHeading: input.heading ?? null,
        lastSpeedMps: input.speedMps ?? null,
        lastUpdatedAt: new Date(),
      })
      .where(eq(users.id, userId))
      .returning({
        id: users.id,
        sharingEnabled: users.sharingEnabled,
        shareLabel: users.shareLabel,
        lastLat: users.lastLat,
        lastLng: users.lastLng,
        lastAccuracyM: users.lastAccuracyM,
        lastHeading: users.lastHeading,
        lastSpeedMps: users.lastSpeedMps,
        lastUpdatedAt: users.lastUpdatedAt,
      });
    return row;
  } catch (error) {
    wrapDbError('updateUserLocation', error);
  }
}

export async function setUserSharingState(
  userId: number,
  sharingEnabled: boolean,
  shareLabel?: string | null,
) {
  try {
    const [row] = await db
      .update(users)
      .set({
        sharingEnabled,
        ...(shareLabel !== undefined ? { shareLabel } : {}),
      })
      .where(eq(users.id, userId))
      .returning({
        id: users.id,
        email: users.email,
        displayName: users.displayName,
        sharingEnabled: users.sharingEnabled,
        shareLabel: users.shareLabel,
        lastLat: users.lastLat,
        lastLng: users.lastLng,
        lastAccuracyM: users.lastAccuracyM,
        lastUpdatedAt: users.lastUpdatedAt,
      });
    return row;
  } catch (error) {
    wrapDbError('setUserSharingState', error);
  }
}

export async function recordLocationHistoryPoints(
  userId: number,
  points: Array<{
    sessionId: string;
    lat: number;
    lng: number;
    accuracyM?: number | null;
    altitudeM?: number | null;
    speedMps?: number | null;
    headingDeg?: number | null;
  }>,
) {
  try {
    if (points.length === 0) return [];
    return await db
      .insert(locationHistory)
      .values(
        points.map((pt) => ({
          userId,
          sessionId: pt.sessionId,
          lat: pt.lat,
          lng: pt.lng,
          accuracyM: pt.accuracyM ?? null,
          altitudeM: pt.altitudeM ?? null,
          speedMps: pt.speedMps ?? null,
          headingDeg: pt.headingDeg ?? null,
        })),
      )
      .returning();
  } catch (error) {
    wrapDbError('recordLocationHistoryPoints', error);
  }
}

export async function listLocationHistory(userId: number, limit = 500) {
  try {
    return await db
      .select()
      .from(locationHistory)
      .where(eq(locationHistory.userId, userId))
      .orderBy(desc(locationHistory.recordedAt))
      .limit(limit);
  } catch (error) {
    wrapDbError('listLocationHistory', error);
  }
}

export async function clearLocationHistory(userId: number) {
  try {
    await db.delete(locationHistory).where(eq(locationHistory.userId, userId));
  } catch (error) {
    wrapDbError('clearLocationHistory', error);
  }
}

export async function listMyShares(userId: number) {
  try {
    return await db
      .select()
      .from(locationShares)
      .where(eq(locationShares.ownerUserId, userId))
      .orderBy(desc(locationShares.createdAt));
  } catch (error) {
    wrapDbError('listMyShares', error);
  }
}

export async function createLocationShare(
  ownerUserId: number,
  authorizedEmail: string,
  permissionLabel = 'viewer',
  expiresInHours?: number | null,
) {
  try {
    const shareToken = crypto.randomBytes(18).toString('base64url');
    const expiresAt =
      expiresInHours && expiresInHours > 0
        ? new Date(Date.now() + expiresInHours * 3600 * 1000)
        : null;
    const [row] = await db
      .insert(locationShares)
      .values({
        ownerUserId,
        authorizedEmail: authorizedEmail.trim().toLowerCase(),
        permissionLabel,
        shareToken,
        isActive: true,
        expiresAt,
      })
      .returning();
    return row;
  } catch (error) {
    wrapDbError('createLocationShare', error);
  }
}

export async function revokeLocationShare(ownerUserId: number, shareId: number) {
  try {
    const [deleted] = await db
      .delete(locationShares)
      .where(and(eq(locationShares.id, shareId), eq(locationShares.ownerUserId, ownerUserId)))
      .returning({ id: locationShares.id });
    return deleted ?? null;
  } catch (error) {
    wrapDbError('revokeLocationShare', error);
  }
}

export async function listSharedWithMe(userEmail: string) {
  try {
    const normalized = userEmail.trim().toLowerCase();
    const activeGrants = await db
      .select({
        shareId: locationShares.id,
        ownerUserId: locationShares.ownerUserId,
        expiresAt: locationShares.expiresAt,
        permissionLabel: locationShares.permissionLabel,
      })
      .from(locationShares)
      .where(
        and(
          eq(locationShares.authorizedEmail, normalized),
          eq(locationShares.isActive, true),
        ),
      );

    const now = Date.now();
    const validOwnerIds = Array.from(
      new Set(
        activeGrants
          .filter((g) => !g.expiresAt || g.expiresAt.getTime() > now)
          .map((g) => g.ownerUserId),
      ),
    );
    if (validOwnerIds.length === 0) return [];

    return await db
      .select({
        id: users.id,
        email: users.email,
        displayName: users.displayName,
        shareLabel: users.shareLabel,
        sharingEnabled: users.sharingEnabled,
        lastLat: users.lastLat,
        lastLng: users.lastLng,
        lastAccuracyM: users.lastAccuracyM,
        lastHeading: users.lastHeading,
        lastSpeedMps: users.lastSpeedMps,
        lastUpdatedAt: users.lastUpdatedAt,
      })
      .from(users)
      .where(and(inArray(users.id, validOwnerIds), eq(users.sharingEnabled, true)));
  } catch (error) {
    wrapDbError('listSharedWithMe', error);
  }
}

export async function getSharedLocationByToken(token: string) {
  try {
    const rows = await db
      .select({
        shareId: locationShares.id,
        expiresAt: locationShares.expiresAt,
        isActive: locationShares.isActive,
        displayName: users.displayName,
        shareLabel: users.shareLabel,
        sharingEnabled: users.sharingEnabled,
        lastLat: users.lastLat,
        lastLng: users.lastLng,
        lastAccuracyM: users.lastAccuracyM,
        lastHeading: users.lastHeading,
        lastUpdatedAt: users.lastUpdatedAt,
      })
      .from(locationShares)
      .innerJoin(users, eq(locationShares.ownerUserId, users.id))
      .where(
        and(
          eq(locationShares.shareToken, token),
          eq(locationShares.isActive, true),
          or(eq(users.sharingEnabled, true)),
        ),
      )
      .limit(1);
    const match = rows[0];
    if (!match) return null;
    if (match.expiresAt && match.expiresAt.getTime() < Date.now()) return null;
    return match;
  } catch (error) {
    wrapDbError('getSharedLocationByToken', error);
  }
}

export async function listSavedRoutes(userId: number) {
  try {
    return await db
      .select()
      .from(savedRoutes)
      .where(eq(savedRoutes.userId, userId))
      .orderBy(desc(savedRoutes.createdAt));
  } catch (error) {
    wrapDbError('listSavedRoutes', error);
  }
}

export async function createSavedRoute(
  userId: number,
  input: {
    name: string;
    mode: string;
    originLabel: string;
    originLat: number;
    originLng: number;
    destLabel: string;
    destLat: number;
    destLng: number;
    distanceM: number;
    durationS: number;
    geometryJson: string;
  },
) {
  try {
    const [row] = await db
      .insert(savedRoutes)
      .values({ userId, ...input })
      .returning();
    return row;
  } catch (error) {
    wrapDbError('createSavedRoute', error);
  }
}

export async function deleteSavedRoute(userId: number, routeId: number) {
  try {
    const [deleted] = await db
      .delete(savedRoutes)
      .where(and(eq(savedRoutes.id, routeId), eq(savedRoutes.userId, userId)))
      .returning({ id: savedRoutes.id });
    return deleted ?? null;
  } catch (error) {
    wrapDbError('deleteSavedRoute', error);
  }
}

// ---------------------------------------------------------------------------
// Sessions, Security Events, Admin RBAC & Audit Logs
// ---------------------------------------------------------------------------
export async function touchUserSession(input: {
  userId: number;
  sessionKey: string;
  deviceLabel: string;
  browser: string;
  os: string;
  ipMasked: string;
  userAgentHash: string;
  authMethod: string;
}): Promise<{ revoked: boolean; created: boolean }> {
  try {
    const inserted = await db
      .insert(userSessions)
      .values({
        userId: input.userId,
        sessionKey: input.sessionKey,
        deviceLabel: input.deviceLabel,
        browser: input.browser,
        os: input.os,
        ipMasked: input.ipMasked,
        userAgentHash: input.userAgentHash,
        authMethod: input.authMethod,
      })
      .onConflictDoNothing({ target: userSessions.sessionKey })
      .returning({ id: userSessions.id });

    if (inserted[0]) {
      return { revoked: false, created: true };
    }

    const existing = await db
      .select({ id: userSessions.id, revokedAt: userSessions.revokedAt })
      .from(userSessions)
      .where(eq(userSessions.sessionKey, input.sessionKey))
      .limit(1);

    if (existing[0]?.revokedAt) {
      return { revoked: true, created: false };
    }

    if (existing[0]) {
      await db
        .update(userSessions)
        .set({
          lastSeenAt: new Date(),
          ipMasked: input.ipMasked,
          deviceLabel: input.deviceLabel,
        })
        .where(eq(userSessions.id, existing[0].id));
    }

    return { revoked: false, created: false };
  } catch (error) {
    wrapDbError('touchUserSession', error);
  }
}

export async function listUserSessions(userId: number, currentSessionKey: string) {
  try {
    const rows = await db
      .select({
        id: userSessions.id,
        sessionKey: userSessions.sessionKey,
        deviceLabel: userSessions.deviceLabel,
        browser: userSessions.browser,
        os: userSessions.os,
        ipMasked: userSessions.ipMasked,
        authMethod: userSessions.authMethod,
        createdAt: userSessions.createdAt,
        lastSeenAt: userSessions.lastSeenAt,
        revokedAt: userSessions.revokedAt,
      })
      .from(userSessions)
      .where(eq(userSessions.userId, userId))
      .orderBy(desc(userSessions.lastSeenAt))
      .limit(20);
    return rows.map((r) => ({
      ...r,
      isCurrent: r.sessionKey === currentSessionKey && !r.revokedAt,
    }));
  } catch (error) {
    wrapDbError('listUserSessions', error);
  }
}

export async function revokeUserSession(userId: number, sessionId: number) {
  try {
    const [updated] = await db
      .update(userSessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(userSessions.id, sessionId), eq(userSessions.userId, userId), isNull(userSessions.revokedAt)))
      .returning({ id: userSessions.id, deviceLabel: userSessions.deviceLabel });
    return updated ?? null;
  } catch (error) {
    wrapDbError('revokeUserSession', error);
  }
}

export async function revokeAllOtherSessions(userId: number, keepSessionKey: string) {
  try {
    const updated = await db
      .update(userSessions)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(userSessions.userId, userId),
          ne(userSessions.sessionKey, keepSessionKey),
          isNull(userSessions.revokedAt),
        ),
      )
      .returning({ id: userSessions.id });
    return updated.length;
  } catch (error) {
    wrapDbError('revokeAllOtherSessions', error);
  }
}

export async function revokeAllUserSessions(userId: number) {
  try {
    const updated = await db
      .update(userSessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(userSessions.userId, userId), isNull(userSessions.revokedAt)))
      .returning({ id: userSessions.id });
    return updated.length;
  } catch (error) {
    wrapDbError('revokeAllUserSessions', error);
  }
}

export async function logSecurityEvent(input: {
  userId?: number | null;
  eventType: string;
  severity?: 'info' | 'warning' | 'critical';
  summary: string;
  actorLabel?: string;
  ipMasked?: string;
}) {
  try {
    await db.insert(securityEvents).values({
      userId: input.userId ?? null,
      eventType: input.eventType.slice(0, 60),
      severity: input.severity ?? 'info',
      summary: input.summary.slice(0, 260),
      actorLabel: (input.actorLabel ?? 'system').slice(0, 80),
      ipMasked: (input.ipMasked ?? 'Hidden').slice(0, 48),
    });
  } catch {
    // Non-blocking audit logging should never take down primary requests
  }
}

export async function listSecurityEventsForUser(userId: number, limit = 30) {
  try {
    return await db
      .select({
        id: securityEvents.id,
        eventType: securityEvents.eventType,
        severity: securityEvents.severity,
        summary: securityEvents.summary,
        actorLabel: securityEvents.actorLabel,
        ipMasked: securityEvents.ipMasked,
        createdAt: securityEvents.createdAt,
      })
      .from(securityEvents)
      .where(eq(securityEvents.userId, userId))
      .orderBy(desc(securityEvents.createdAt))
      .limit(limit);
  } catch (error) {
    wrapDbError('listSecurityEventsForUser', error);
  }
}

export async function listRecentSecurityEvents(limit = 60) {
  try {
    return await db
      .select({
        id: securityEvents.id,
        eventType: securityEvents.eventType,
        severity: securityEvents.severity,
        summary: securityEvents.summary,
        actorLabel: securityEvents.actorLabel,
        ipMasked: securityEvents.ipMasked,
        createdAt: securityEvents.createdAt,
      })
      .from(securityEvents)
      .orderBy(desc(securityEvents.createdAt))
      .limit(limit);
  } catch (error) {
    wrapDbError('listRecentSecurityEvents', error);
  }
}

export async function getSecurityOverviewForUser(userId: number) {
  try {
    const [userRow] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!userRow) throw new Error('User not found.');

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const activeSessions = await db
      .select({ id: userSessions.id })
      .from(userSessions)
      .where(and(eq(userSessions.userId, userId), isNull(userSessions.revokedAt)));

    const recentEvents = await db
      .select({
        eventType: securityEvents.eventType,
        severity: securityEvents.severity,
      })
      .from(securityEvents)
      .where(and(eq(securityEvents.userId, userId), gte(securityEvents.createdAt, since)));

    const failedLogins24h = recentEvents.filter((e) => e.eventType === 'login_failed').length;
    const alerts24h = recentEvents.filter(
      (e) => e.severity === 'warning' || e.severity === 'critical',
    ).length;

    let score = 45;
    const recommendations: string[] = [];

    if (userRow.emailVerified) score += 20;
    else recommendations.push('Verify your email address to protect password recovery and account access.');

    if (userRow.mfaEnabled) score += 25;
    else recommendations.push('Enable multi-factor authentication (MFA) for stronger sign-in protection.');

    if (activeSessions.length <= 3) score += 5;
    else recommendations.push('Review active sessions and revoke any devices you no longer recognize.');

    if (!userRow.sharingEnabled) score += 5;
    else recommendations.push('Live location sharing is enabled — turn it off when not needed.');

    if (alerts24h > 0) score = Math.max(25, score - Math.min(20, alerts24h * 5));

    score = Math.min(100, Math.max(0, score));
    const statusLabel: 'Strong' | 'Good' | 'Needs Attention' =
      score >= 80 ? 'Strong' : score >= 60 ? 'Good' : 'Needs Attention';

    return {
      score,
      statusLabel,
      emailVerified: userRow.emailVerified,
      mfaEnabled: userRow.mfaEnabled,
      role: userRow.role,
      accountStatus: userRow.accountStatus,
      activeSessionCount: activeSessions.length,
      failedLogins24h,
      alerts24h,
      lastLoginAt: userRow.lastLoginAt,
      sharingEnabled: userRow.sharingEnabled,
      recommendations,
    };
  } catch (error) {
    wrapDbError('getSecurityOverviewForUser', error);
  }
}

export async function listAllUsersForAdmin() {
  try {
    return await db
      .select({
        id: users.id,
        uid: users.uid,
        email: users.email,
        displayName: users.displayName,
        role: users.role,
        accountStatus: users.accountStatus,
        emailVerified: users.emailVerified,
        mfaEnabled: users.mfaEnabled,
        sharingEnabled: users.sharingEnabled,
        lastLoginAt: users.lastLoginAt,
        suspendedReason: users.suspendedReason,
        createdAt: users.createdAt,
      })
      .from(users)
      .orderBy(desc(users.createdAt))
      .limit(100);
  } catch (error) {
    wrapDbError('listAllUsersForAdmin', error);
  }
}

export async function updateUserRoleAndStatus(
  targetUserId: number,
  patch: { role?: 'user' | 'analyst' | 'admin'; accountStatus?: 'active' | 'suspended'; suspendedReason?: string | null },
) {
  try {
    const updates: Record<string, unknown> = {};
    if (patch.role) updates['role'] = patch.role;
    if (patch.accountStatus) {
      updates['accountStatus'] = patch.accountStatus;
      if (patch.accountStatus === 'suspended') {
        updates['suspendedAt'] = new Date();
        updates['suspendedReason'] = patch.suspendedReason?.slice(0, 200) || 'Suspended by administrator';
      } else {
        updates['suspendedAt'] = null;
        updates['suspendedReason'] = null;
      }
    }
    const [updated] = await db
      .update(users)
      .set(updates)
      .where(eq(users.id, targetUserId))
      .returning({
        id: users.id,
        uid: users.uid,
        email: users.email,
        displayName: users.displayName,
        role: users.role,
        accountStatus: users.accountStatus,
        emailVerified: users.emailVerified,
        mfaEnabled: users.mfaEnabled,
        sharingEnabled: users.sharingEnabled,
        lastLoginAt: users.lastLoginAt,
        suspendedReason: users.suspendedReason,
        createdAt: users.createdAt,
      });
    return updated ?? null;
  } catch (error) {
    wrapDbError('updateUserRoleAndStatus', error);
  }
}

export async function logAdminAudit(input: {
  actorUserId: number;
  actorEmail: string;
  action: string;
  targetUserId?: number | null;
  targetLabel?: string;
  metadata?: Record<string, unknown>;
}) {
  try {
    await db.insert(adminAuditLogs).values({
      actorUserId: input.actorUserId,
      actorEmailMasked: maskEmail(input.actorEmail),
      action: input.action.slice(0, 80),
      targetUserId: input.targetUserId ?? null,
      targetLabel: (input.targetLabel ?? '').slice(0, 120),
      metadataJson: JSON.stringify(input.metadata ?? {}).slice(0, 1000),
    });
  } catch {
    // Non-blocking audit logging
  }
}

export async function listAdminAuditLogs(limit = 50) {
  try {
    return await db
      .select({
        id: adminAuditLogs.id,
        actorEmailMasked: adminAuditLogs.actorEmailMasked,
        action: adminAuditLogs.action,
        targetUserId: adminAuditLogs.targetUserId,
        targetLabel: adminAuditLogs.targetLabel,
        metadataJson: adminAuditLogs.metadataJson,
        createdAt: adminAuditLogs.createdAt,
      })
      .from(adminAuditLogs)
      .orderBy(desc(adminAuditLogs.createdAt))
      .limit(limit);
  } catch (error) {
    wrapDbError('listAdminAuditLogs', error);
  }
}

export async function recordApiUsageBatch(
  items: Array<{ routeGroup: string; method: string; statusBucket: string; count: number }>,
) {
  if (items.length === 0) return;
  try {
    const windowStart = new Date();
    windowStart.setMinutes(0, 0, 0);
    for (const item of items) {
      const existing = await db
        .select({ id: apiUsageMetrics.id, requestCount: apiUsageMetrics.requestCount })
        .from(apiUsageMetrics)
        .where(
          and(
            eq(apiUsageMetrics.routeGroup, item.routeGroup),
            eq(apiUsageMetrics.method, item.method),
            eq(apiUsageMetrics.statusBucket, item.statusBucket),
            eq(apiUsageMetrics.windowStart, windowStart),
          ),
        )
        .limit(1);
      if (existing[0]) {
        await db
          .update(apiUsageMetrics)
          .set({ requestCount: sql`${apiUsageMetrics.requestCount} + ${item.count}` })
          .where(eq(apiUsageMetrics.id, existing[0].id));
      } else {
        await db.insert(apiUsageMetrics).values({
          routeGroup: item.routeGroup,
          method: item.method,
          statusBucket: item.statusBucket,
          requestCount: item.count,
          windowStart,
        });
      }
    }
  } catch {
    // Non-blocking metrics flush
  }
}

export async function listApiUsageMetrics() {
  try {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const rows = await db
      .select({
        routeGroup: apiUsageMetrics.routeGroup,
        method: apiUsageMetrics.method,
        statusBucket: apiUsageMetrics.statusBucket,
        requestCount: apiUsageMetrics.requestCount,
      })
      .from(apiUsageMetrics)
      .where(gte(apiUsageMetrics.windowStart, since));

    const agg = new Map<string, { routeGroup: string; method: string; statusBucket: string; requestCount: number }>();
    for (const r of rows) {
      const key = `${r.routeGroup}|${r.method}|${r.statusBucket}`;
      const cur = agg.get(key);
      if (cur) cur.requestCount += r.requestCount;
      else agg.set(key, { ...r });
    }
    return Array.from(agg.values()).sort((a, b) => b.requestCount - a.requestCount);
  } catch (error) {
    wrapDbError('listApiUsageMetrics', error);
  }
}
