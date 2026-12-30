import {
  boolean,
  doublePrecision,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  sharingEnabled: boolean('sharing_enabled').notNull().default(false),
  shareLabel: text('share_label'),
  lastLat: doublePrecision('last_lat'),
  lastLng: doublePrecision('last_lng'),
  lastAccuracyM: doublePrecision('last_accuracy_m'),
  lastHeading: doublePrecision('last_heading'),
  lastSpeedMps: doublePrecision('last_speed_mps'),
  lastUpdatedAt: timestamp('last_updated_at'),
  role: text('role').notNull().default('user'),
  accountStatus: text('account_status').notNull().default('active'),
  emailVerified: boolean('email_verified').notNull().default(false),
  mfaEnabled: boolean('mfa_enabled').notNull().default(false),
  lastLoginAt: timestamp('last_login_at'),
  suspendedAt: timestamp('suspended_at'),
  suspendedReason: text('suspended_reason'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const userSessions = pgTable(
  'user_sessions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    sessionKey: text('session_key').notNull().unique(),
    deviceLabel: text('device_label').notNull().default('Unknown device'),
    browser: text('browser').notNull().default('Browser'),
    os: text('os').notNull().default('Unknown OS'),
    ipMasked: text('ip_masked').notNull().default('Hidden'),
    userAgentHash: text('user_agent_hash').notNull(),
    authMethod: text('auth_method').notNull().default('firebase'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    lastSeenAt: timestamp('last_seen_at').defaultNow().notNull(),
    revokedAt: timestamp('revoked_at'),
  },
  (table) => [index('user_sessions_user_idx').on(table.userId, table.lastSeenAt)],
);

export const securityEvents = pgTable(
  'security_events',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    eventType: text('event_type').notNull(),
    severity: text('severity').notNull().default('info'),
    summary: text('summary').notNull(),
    actorLabel: text('actor_label').notNull().default('system'),
    ipMasked: text('ip_masked').notNull().default('Hidden'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('security_events_user_created_idx').on(table.userId, table.createdAt),
    index('security_events_created_idx').on(table.createdAt),
  ],
);

export const adminAuditLogs = pgTable(
  'admin_audit_logs',
  {
    id: serial('id').primaryKey(),
    actorUserId: integer('actor_user_id')
      .references(() => users.id, { onDelete: 'set null' }),
    actorEmailMasked: text('actor_email_masked').notNull(),
    action: text('action').notNull(),
    targetUserId: integer('target_user_id'),
    targetLabel: text('target_label').notNull().default(''),
    metadataJson: text('metadata_json').notNull().default('{}'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('admin_audit_logs_created_idx').on(table.createdAt)],
);

export const apiUsageMetrics = pgTable(
  'api_usage_metrics',
  {
    id: serial('id').primaryKey(),
    routeGroup: text('route_group').notNull(),
    method: text('method').notNull(),
    statusBucket: text('status_bucket').notNull(),
    requestCount: integer('request_count').notNull().default(0),
    windowStart: timestamp('window_start').notNull(),
  },
  (table) => [index('api_usage_metrics_window_idx').on(table.windowStart, table.routeGroup)],
);

export const customMarkers = pgTable(
  'custom_markers',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    title: text('title').notNull(),
    description: text('description').default(''),
    category: text('category').notNull().default('landmark'),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    elevationM: doublePrecision('elevation_m'),
    color: text('color').notNull().default('#0ea5e9'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('custom_markers_user_idx').on(table.userId)],
);

export const locationHistory = pgTable(
  'location_history',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    sessionId: text('session_id').notNull(),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    accuracyM: doublePrecision('accuracy_m'),
    altitudeM: doublePrecision('altitude_m'),
    speedMps: doublePrecision('speed_mps'),
    headingDeg: doublePrecision('heading_deg'),
    recordedAt: timestamp('recorded_at').defaultNow().notNull(),
  },
  (table) => [index('location_history_user_recorded_idx').on(table.userId, table.recordedAt)],
);

export const locationShares = pgTable(
  'location_shares',
  {
    id: serial('id').primaryKey(),
    ownerUserId: integer('owner_user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    authorizedEmail: text('authorized_email').notNull(),
    permissionLabel: text('permission_label').notNull().default('viewer'),
    shareToken: text('share_token').notNull().unique(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    expiresAt: timestamp('expires_at'),
  },
  (table) => [
    index('location_shares_owner_idx').on(table.ownerUserId),
    index('location_shares_email_idx').on(table.authorizedEmail),
  ],
);

export const savedRoutes = pgTable(
  'saved_routes',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    mode: text('mode').notNull().default('driving'),
    originLabel: text('origin_label').notNull(),
    originLat: doublePrecision('origin_lat').notNull(),
    originLng: doublePrecision('origin_lng').notNull(),
    destLabel: text('dest_label').notNull(),
    destLat: doublePrecision('dest_lat').notNull(),
    destLng: doublePrecision('dest_lng').notNull(),
    distanceM: doublePrecision('distance_m').notNull(),
    durationS: doublePrecision('duration_s').notNull(),
    geometryJson: text('geometry_json').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('saved_routes_user_idx').on(table.userId)],
);

// ---------------------------------------------------------------------------
// OMNIVEX Enterprise Geospatial Intelligence & Device Monitoring Tables
// ---------------------------------------------------------------------------

export const organizations = pgTable('organizations', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  ownerUserId: integer('owner_user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  retentionDays: integer('retention_days').notNull().default(30),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const organizationMembers = pgTable(
  'organization_members',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    memberRole: text('member_role').notNull().default('member'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('org_members_org_idx').on(table.organizationId),
    index('org_members_user_idx').on(table.userId),
  ],
);

export const registeredDevices = pgTable(
  'registered_devices',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    ownerUserId: integer('owner_user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    deviceUid: text('device_uid').notNull().unique(),
    name: text('name').notNull(),
    category: text('category').notNull().default('android'),
    platform: text('platform').notNull().default('Android'),
    groupName: text('group_name').notNull().default(''),
    tags: text('tags').notNull().default(''),
    tokenHash: text('token_hash').notNull(),
    consentGranted: boolean('consent_granted').notNull().default(true),
    consentRecordedAt: timestamp('consent_recorded_at').defaultNow().notNull(),
    permissionStatus: text('permission_status').notNull().default('granted'),
    batteryPct: integer('battery_pct'),
    isCharging: boolean('is_charging'),
    lastLat: doublePrecision('last_lat'),
    lastLng: doublePrecision('last_lng'),
    lastAccuracyM: doublePrecision('last_accuracy_m'),
    lastSpeedMps: doublePrecision('last_speed_mps'),
    lastHeadingDeg: doublePrecision('last_heading_deg'),
    lastReportedAt: timestamp('last_reported_at'),
    status: text('status').notNull().default('active'),
    revokedAt: timestamp('revoked_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('registered_devices_owner_idx').on(table.ownerUserId),
    index('registered_devices_org_idx').on(table.organizationId),
    index('registered_devices_status_idx').on(table.status, table.lastReportedAt),
  ],
);

export const devicePermissions = pgTable(
  'device_permissions',
  {
    id: serial('id').primaryKey(),
    deviceId: integer('device_id')
      .references(() => registeredDevices.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    permissionType: text('permission_type').notNull().default('location_sharing'),
    granted: boolean('granted').notNull().default(true),
    consentText: text('consent_text').notNull(),
    recordedAt: timestamp('recorded_at').defaultNow().notNull(),
  },
  (table) => [index('device_permissions_device_idx').on(table.deviceId)],
);

export const deviceLocations = pgTable(
  'device_locations',
  {
    id: serial('id').primaryKey(),
    deviceId: integer('device_id')
      .references(() => registeredDevices.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    accuracyM: doublePrecision('accuracy_m'),
    altitudeM: doublePrecision('altitude_m'),
    speedMps: doublePrecision('speed_mps'),
    headingDeg: doublePrecision('heading_deg'),
    batteryPct: integer('battery_pct'),
    source: text('source').notNull().default('device_api'),
    recordedAt: timestamp('recorded_at').defaultNow().notNull(),
  },
  (table) => [
    index('device_locations_device_time_idx').on(table.deviceId, table.recordedAt),
    index('device_locations_user_time_idx').on(table.userId, table.recordedAt),
  ],
);

export const geofenceZones = pgTable(
  'geofence_zones',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    ownerUserId: integer('owner_user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    zoneType: text('zone_type').notNull().default('circle'),
    centerLat: doublePrecision('center_lat').notNull(),
    centerLng: doublePrecision('center_lng').notNull(),
    radiusM: doublePrecision('radius_m'),
    geometryJson: text('geometry_json'),
    color: text('color').notNull().default('#3b82f6'),
    alertOnEnter: boolean('alert_on_enter').notNull().default(true),
    alertOnExit: boolean('alert_on_exit').notNull().default(true),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('geofence_zones_owner_idx').on(table.ownerUserId),
    index('geofence_zones_org_idx').on(table.organizationId),
  ],
);

export const geofenceEvents = pgTable(
  'geofence_events',
  {
    id: serial('id').primaryKey(),
    zoneId: integer('zone_id')
      .references(() => geofenceZones.id, { onDelete: 'cascade' })
      .notNull(),
    deviceId: integer('device_id')
      .references(() => registeredDevices.id, { onDelete: 'cascade' })
      .notNull(),
    ownerUserId: integer('owner_user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    eventType: text('event_type').notNull(),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    distanceM: doublePrecision('distance_m'),
    triggeredAt: timestamp('triggered_at').defaultNow().notNull(),
  },
  (table) => [
    index('geofence_events_owner_time_idx').on(table.ownerUserId, table.triggeredAt),
    index('geofence_events_device_zone_idx').on(table.deviceId, table.zoneId, table.triggeredAt),
  ],
);

export const securityAlerts = pgTable(
  'security_alerts',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'set null' }),
    ownerUserId: integer('owner_user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    deviceId: integer('device_id')
      .references(() => registeredDevices.id, { onDelete: 'set null' }),
    zoneId: integer('zone_id')
      .references(() => geofenceZones.id, { onDelete: 'set null' }),
    alertType: text('alert_type').notNull(),
    severity: text('severity').notNull().default('info'),
    title: text('title').notNull(),
    message: text('message').notNull(),
    acknowledged: boolean('acknowledged').notNull().default(false),
    acknowledgedAt: timestamp('acknowledged_at'),
    workflowStatus: text('workflow_status').notNull().default('open'),
    snoozedUntil: timestamp('snoozed_until'),
    resolutionNote: text('resolution_note').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('security_alerts_owner_time_idx').on(table.ownerUserId, table.createdAt),
    index('security_alerts_ack_idx').on(table.ownerUserId, table.acknowledged),
  ],
);

export const alertRules = pgTable('alert_rules', {
  id: serial('id').primaryKey(),
  ownerUserId: integer('owner_user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  organizationId: integer('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  lowBatteryEnabled: boolean('low_battery_enabled').notNull().default(true),
  lowBatteryPct: integer('low_battery_pct').notNull().default(20),
  offlineEnabled: boolean('offline_enabled').notNull().default(true),
  offlineMinutes: integer('offline_minutes').notNull().default(30),
  speedEnabled: boolean('speed_enabled').notNull().default(false),
  maxSpeedMps: doublePrecision('max_speed_mps').notNull().default(35),
  webhookEnabled: boolean('webhook_enabled').notNull().default(false),
  webhookUrl: text('webhook_url'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const devicePairingCodes = pgTable(
  'device_pairing_codes',
  {
    id: serial('id').primaryKey(),
    deviceId: integer('device_id')
      .references(() => registeredDevices.id, { onDelete: 'cascade' })
      .notNull(),
    ownerUserId: integer('owner_user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    codeHash: text('code_hash').notNull().unique(),
    expiresAt: timestamp('expires_at').notNull(),
    consumedAt: timestamp('consumed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('device_pairing_codes_device_idx').on(table.deviceId),
    index('device_pairing_codes_expires_idx').on(table.expiresAt),
  ],
);

export const deviceShareLinks = pgTable(
  'device_share_links',
  {
    id: serial('id').primaryKey(),
    deviceId: integer('device_id')
      .references(() => registeredDevices.id, { onDelete: 'cascade' })
      .notNull(),
    ownerUserId: integer('owner_user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    label: text('label').notNull().default(''),
    tokenHash: text('token_hash').notNull().unique(),
    includeTrail: boolean('include_trail').notNull().default(true),
    expiresAt: timestamp('expires_at').notNull(),
    revokedAt: timestamp('revoked_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('device_share_links_device_idx').on(table.deviceId),
    index('device_share_links_expires_idx').on(table.expiresAt),
  ],
);
