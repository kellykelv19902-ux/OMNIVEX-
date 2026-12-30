import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  Compass,
  FileText,
  Globe2,
  LayoutDashboard,
  MapPin,
  PlusCircle,
  Radar,
  Settings,
  Shield,
  Smartphone,
  Users,
  X,
} from 'lucide-react';
import type {
  CommandModuleId,
  GeofenceEventRecord,
  GeofenceZoneRecord,
  PlatformAnalytics,
  PlatformOverview,
  ProviderStatus,
  RegisteredDeviceRecord,
  SecurityAlertRecord,
  UserProfile,
} from '../../types/geo.ts';
import type { SocketStatus } from '../../hooks/useOmnivexSocket.ts';
import type { TrailPoint } from '../../lib/tripAnalytics.ts';
import {
  fetchAlerts,
  fetchAnalytics,
  fetchGeofenceEvents,
  fetchGeofenceZones,
  fetchPlatformOverview,
  fetchRegisteredDevices,
} from '../../lib/platformApi.ts';
import { DeviceIntelligenceModule, DeviceRegistrationModule } from './DevicesAndRegistration.tsx';
import {
  AlertManagementModule,
  GeofenceManagerModule,
  GeographicMonitoringModule,
  LocationAnalyticsModule,
} from './MonitoringAndAnalytics.tsx';
import { AuditLogsModule, SystemSettingsModule, UsersAndRolesModule } from './AdminAndSettingsModules.tsx';

const NAV_ITEMS: Array<{ id: CommandModuleId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'explorer', label: 'Earth Explorer', icon: Globe2 },
  { id: 'devices', label: 'Devices', icon: Smartphone },
  { id: 'monitoring', label: 'Monitoring', icon: Activity },
  { id: 'geofences', label: 'Geofences', icon: Radar },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'security', label: 'Security Centre', icon: Shield },
  { id: 'alerts', label: 'Alerts', icon: Bell },
  { id: 'register', label: 'Register Device', icon: PlusCircle },
  { id: 'users', label: 'Users & Roles', icon: Users },
  { id: 'audit', label: 'Audit Logs', icon: FileText },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export interface CommandSuiteProps {
  open: boolean;
  initialModule?: CommandModuleId;
  onClose: () => void;
  onModuleChange?: (moduleId: CommandModuleId) => void;
  profile: UserProfile | null;
  providerStatus: ProviderStatus;
  mapCenter: { lat: number; lng: number };
  wsStatus: SocketStatus;
  refreshTick: number;
  draftPolygon?: { geometryJson: string; centerLat: number; centerLng: number } | null;
  onClearDraftPolygon?: () => void;
  onStartDrawPolygon?: () => void;
  onJumpToLocation: (lat: number, lng: number, label: string) => void;
  onOpenSecurityCenter: () => void;
  onOpenClassicSettings: () => void;
  onToggleDayNight: () => void;
  onSwitchBaseStyle: (style: 'satellite' | 'standard' | 'dark') => void;
  onDevicesUpdated: (devices: RegisteredDeviceRecord[], zones: GeofenceZoneRecord[]) => void;
  onPlotHistoryTrail?: (deviceName: string, points: TrailPoint[]) => void;
  onAccountDeleted?: () => void;
}

export const CommandSuite: React.FC<CommandSuiteProps> = ({
  open,
  initialModule = 'overview',
  onClose,
  onModuleChange,
  profile,
  providerStatus,
  mapCenter,
  wsStatus,
  refreshTick,
  draftPolygon,
  onClearDraftPolygon,
  onStartDrawPolygon,
  onJumpToLocation,
  onOpenSecurityCenter,
  onOpenClassicSettings,
  onToggleDayNight,
  onSwitchBaseStyle,
  onDevicesUpdated,
  onPlotHistoryTrail,
  onAccountDeleted,
}) => {
  const [active, setActive] = useState<CommandModuleId>(initialModule);
  const [overview, setOverview] = useState<PlatformOverview | null>(null);
  const [devices, setDevices] = useState<RegisteredDeviceRecord[]>([]);
  const [zones, setZones] = useState<GeofenceZoneRecord[]>([]);
  const [gfEvents, setGfEvents] = useState<GeofenceEventRecord[]>([]);
  const [alerts, setAlerts] = useState<SecurityAlertRecord[]>([]);
  const [analytics, setAnalytics] = useState<PlatformAnalytics | null>(null);
  const [loading, setLoading] = useState(false);

  const isSignedIn = Boolean(profile);
  const isAdmin = profile?.role === 'admin';

  useEffect(() => {
    if (open) setActive(initialModule);
  }, [open, initialModule]);

  const loadAll = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    try {
      const [ovRes, devRes, zoneRes, evRes, alRes, anRes] = await Promise.allSettled([
        fetchPlatformOverview(),
        fetchRegisteredDevices(profile.role === 'admin'),
        fetchGeofenceZones(profile.role === 'admin'),
        fetchGeofenceEvents(profile.role === 'admin'),
        fetchAlerts(profile.role === 'admin'),
        fetchAnalytics(profile.role === 'admin'),
      ]);
      const loadedDevs = devRes.status === 'fulfilled' ? devRes.value : [];
      const loadedZones = zoneRes.status === 'fulfilled' ? zoneRes.value : [];
      if (ovRes.status === 'fulfilled') setOverview(ovRes.value);
      if (devRes.status === 'fulfilled') setDevices(loadedDevs);
      if (zoneRes.status === 'fulfilled') setZones(loadedZones);
      if (evRes.status === 'fulfilled') setGfEvents(evRes.value);
      if (alRes.status === 'fulfilled') setAlerts(alRes.value);
      if (anRes.status === 'fulfilled') setAnalytics(anRes.value);
      if (devRes.status === 'fulfilled' || zoneRes.status === 'fulfilled') {
        onDevicesUpdated(loadedDevs, loadedZones);
      }
    } finally {
      setLoading(false);
    }
  }, [profile, onDevicesUpdated]);

  useEffect(() => {
    if (open && profile) {
      void loadAll();
    }
  }, [open, profile, refreshTick, loadAll]);

  if (!open) return null;

  const handleSelectNav = (id: CommandModuleId) => {
    if (id === 'explorer') {
      onClose();
      return;
    }
    if (id === 'security') {
      onClose();
      onOpenSecurityCenter();
      return;
    }
    setActive(id);
    onModuleChange?.(id);
  };

  const unreadCount = overview?.unacknowledgedAlerts ?? alerts.filter((a) => !a.acknowledged).length;

  return (
    <div className="fixed inset-0 z-50 flex bg-[#050811]/95 backdrop-blur-md">
      {/* Desktop sidebar rail */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-white/10 bg-[#070b14] md:flex">
        <div className="flex h-14 items-center justify-between border-b border-white/10 px-4">
          <span className="text-sm font-semibold tracking-[0.18em] text-white">OMNIVEX</span>
          <span className="font-mono text-[10px] text-slate-400">
            {wsStatus === 'connected' ? 'WS live' : wsStatus === 'connecting' ? 'WS...' : 'Offline'}
          </span>
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto p-2">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = active === item.id;
            return (
              <button
                key={item.id}
                onClick={() => handleSelectNav(item.id)}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                  isActive
                    ? 'bg-blue-600/20 text-blue-200'
                    : 'text-slate-400 hover:bg-white/[0.04] hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2.5 whitespace-nowrap">
                  <Icon className="h-4 w-4 shrink-0" />
                  {item.label}
                </span>
                {item.id === 'alerts' && unreadCount > 0 && (
                  <span className="font-mono text-[10px] text-amber-300 tabular-nums">{unreadCount}</span>
                )}
              </button>
            );
          })}
        </nav>
        <div className="border-t border-white/10 p-3 text-[11px] text-slate-500">
          <div className="truncate text-slate-300">{profile?.email || 'Guest view'}</div>
          <div className="mt-0.5 capitalize">{profile?.role || 'Sign in required'}</div>
        </div>
      </aside>

      {/* Main module content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-white/10 bg-[#070b14]/90 px-4">
          <div className="flex min-w-0 items-center gap-2 text-xs">
            <span className="font-semibold tracking-wider text-white md:hidden">OMNIVEX</span>
            <span className="text-slate-500 md:hidden">/</span>
            <span className="truncate font-medium text-slate-200">
              {NAV_ITEMS.find((n) => n.id === active)?.label ?? 'Command Suite'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-500/30 bg-blue-600/15 px-3 py-1.5 text-xs font-medium text-blue-200 hover:bg-blue-600/25 whitespace-nowrap"
            >
              <Compass className="h-3.5 w-3.5" /> Return to Globe
            </button>
            <button
              onClick={onClose}
              aria-label="Close command suite"
              className="rounded-lg border border-white/10 p-1.5 text-slate-300 hover:bg-white/10"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Mobile horizontal module nav */}
        <div className="flex gap-1 overflow-x-auto border-b border-white/10 bg-[#070b14] px-2 py-2 md:hidden">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = active === item.id;
            return (
              <button
                key={item.id}
                onClick={() => handleSelectNav(item.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                  isActive ? 'bg-blue-600/25 text-blue-200' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        <main className="flex-1 overflow-y-auto p-4 sm:p-6">
          {!isSignedIn && active !== 'explorer' ? (
            <div className="mx-auto mt-10 max-w-md rounded-xl border border-white/10 bg-slate-900/50 p-6 text-center">
              <Shield className="mx-auto mb-3 h-7 w-7 text-blue-400" />
              <h2 className="text-base font-semibold text-white">Authentication Required</h2>
              <p className="mt-1.5 text-xs text-slate-400">
                Sign in via the Profile tab on the Earth Explorer to enroll authorized devices, configure PostGIS geofences, receive real-time WebSocket alerts, and view analytics.
              </p>
              <button
                onClick={onClose}
                className="mt-4 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500"
              >
                Back to Earth Explorer
              </button>
            </div>
          ) : (
            <div className="mx-auto max-w-6xl space-y-6">
              {active === 'overview' && (
                <div className="space-y-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-xl font-semibold text-white">Overview Dashboard</h2>
                      <p className="text-xs text-slate-400">
                        Live operational metrics from Cloud SQL PostgreSQL, PostGIS, and authorized WebSocket streams.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <button
                        onClick={() => {
                          onSwitchBaseStyle('satellite');
                          onClose();
                        }}
                        className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-slate-200 hover:bg-white/10"
                      >
                        Satellite 3D
                      </button>
                      <button
                        onClick={() => {
                          onToggleDayNight();
                          onClose();
                        }}
                        className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-slate-200 hover:bg-white/10"
                      >
                        Day / Night Solar
                      </button>
                      <button
                        onClick={() => setActive('register')}
                        className="rounded-lg bg-blue-600 px-3 py-1.5 font-medium text-white hover:bg-blue-500"
                      >
                        Enroll Device
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                    <div className="rounded-xl border border-white/10 bg-slate-900/40 p-4">
                      <div className="text-xs text-slate-400">Registered devices</div>
                      <div className="mt-1 font-mono text-2xl font-semibold text-white tabular-nums">
                        {overview?.totalDevices ?? devices.length}
                      </div>
                      <div className="mt-1 text-[11px] text-slate-400">
                        {overview?.liveDevices ?? 0} live · {overview?.delayedDevices ?? 0} delayed ·{' '}
                        {overview?.offlineDevices ?? 0} offline
                      </div>
                    </div>
                    <div className="rounded-xl border border-white/10 bg-slate-900/40 p-4">
                      <div className="text-xs text-slate-400">Active monitoring zones</div>
                      <div className="mt-1 font-mono text-2xl font-semibold text-white tabular-nums">
                        {overview?.activeZones ?? zones.filter((z) => z.isActive).length}
                      </div>
                      <div className="mt-1 text-[11px] text-slate-400">
                        PostGIS {overview?.postgisEnabled ? 'active' : 'checking'}
                      </div>
                    </div>
                    <div className="rounded-xl border border-white/10 bg-slate-900/40 p-4">
                      <div className="text-xs text-slate-400">Open alerts</div>
                      <div className="mt-1 font-mono text-2xl font-semibold text-white tabular-nums">
                        {unreadCount}
                      </div>
                      <div className="mt-1 text-[11px] text-slate-400">
                        {overview?.geofenceEvents24h ?? 0} geofence events (24h)
                      </div>
                    </div>
                    <div className="rounded-xl border border-white/10 bg-slate-900/40 p-4">
                      <div className="text-xs text-slate-400">Location reports (24h)</div>
                      <div className="mt-1 font-mono text-2xl font-semibold text-white tabular-nums">
                        {overview?.locationReports24h ?? 0}
                      </div>
                      <div className="mt-1 text-[11px] text-slate-400">
                        Database {overview?.databaseConnected ? 'connected' : 'checking'} · WS {wsStatus}
                      </div>
                    </div>
                  </div>

                  <div className="grid gap-4 lg:grid-cols-2">
                    <div className="rounded-xl border border-white/10 bg-slate-900/40 p-4">
                      <div className="mb-3 flex items-center justify-between">
                        <h3 className="text-sm font-medium text-white">Recent Authorized Device Updates</h3>
                        <button onClick={() => setActive('devices')} className="text-xs text-blue-400 hover:text-blue-300">
                          View all
                        </button>
                      </div>
                      {loading && !overview ? (
                        <p className="text-xs text-slate-400">Loading telemetry...</p>
                      ) : (overview?.recentUpdates ?? []).length === 0 ? (
                        <p className="text-xs text-slate-500">
                          No live reports yet. Enroll an authorized device in Register Device to stream real coordinates.
                        </p>
                      ) : (
                        <div className="space-y-2 text-xs">
                          {overview!.recentUpdates.map((u) => (
                            <div
                              key={u.deviceId}
                              className="flex items-center justify-between gap-2 border-b border-white/[0.06] pb-2 last:border-b-0 last:pb-0"
                            >
                              <div>
                                <div className="font-medium text-white">{u.deviceName}</div>
                                <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                                  {u.lat.toFixed(4)}, {u.lng.toFixed(4)} · {u.signalState}
                                </div>
                              </div>
                              <button
                                onClick={() => {
                                  onJumpToLocation(u.lat, u.lng, u.deviceName);
                                  onClose();
                                }}
                                className="rounded-md border border-white/10 p-1.5 text-blue-300 hover:bg-blue-500/10"
                                title="Locate on globe"
                              >
                                <MapPin className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="rounded-xl border border-white/10 bg-slate-900/40 p-4">
                      <div className="mb-3 flex items-center justify-between">
                        <h3 className="text-sm font-medium text-white">Recent Alerts</h3>
                        <button onClick={() => setActive('alerts')} className="text-xs text-blue-400 hover:text-blue-300">
                          Alert centre
                        </button>
                      </div>
                      {(overview?.recentAlerts ?? alerts.slice(0, 5)).length === 0 ? (
                        <p className="text-xs text-slate-500">No geofence or security alerts recorded.</p>
                      ) : (
                        <div className="space-y-2 text-xs">
                          {(overview?.recentAlerts ?? alerts.slice(0, 5)).map((a) => (
                            <div key={a.id} className="border-b border-white/[0.06] pb-2 last:border-b-0 last:pb-0">
                              <div className="font-medium text-white">{a.title}</div>
                              <div className="mt-0.5 text-[11px] text-slate-400">
                                {a.severity} · {new Date(a.createdAt).toLocaleString()}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {active === 'devices' && (
                <DeviceIntelligenceModule
                  devices={devices}
                  onRefresh={() => void loadAll()}
                  onJumpToLocation={(lat, lng, label) => {
                    onJumpToLocation(lat, lng, label);
                    onClose();
                  }}
                  onPlotHistoryTrail={(deviceName, pts) => {
                    onPlotHistoryTrail?.(deviceName, pts);
                    onClose();
                  }}
                  onOpenRegister={() => setActive('register')}
                />
              )}

              {active === 'register' && (
                <DeviceRegistrationModule onRegistered={() => void loadAll()} />
              )}

              {active === 'geofences' && (
                <GeofenceManagerModule
                  zones={zones}
                  mapCenter={mapCenter}
                  draftPolygon={draftPolygon}
                  onClearDraftPolygon={onClearDraftPolygon}
                  onStartDrawPolygon={onStartDrawPolygon}
                  onRefresh={() => void loadAll()}
                  onJumpToLocation={(lat, lng, label) => {
                    onJumpToLocation(lat, lng, label);
                    onClose();
                  }}
                />
              )}

              {active === 'monitoring' && (
                <GeographicMonitoringModule
                  zones={zones}
                  events={gfEvents}
                  onJumpToLocation={(lat, lng, label) => {
                    onJumpToLocation(lat, lng, label);
                    onClose();
                  }}
                />
              )}

              {active === 'analytics' && <LocationAnalyticsModule analytics={analytics} />}

              {active === 'alerts' && (
                <AlertManagementModule alerts={alerts} onRefresh={() => void loadAll()} />
              )}

              {active === 'users' && <UsersAndRolesModule isAdmin={isAdmin} />}

              {active === 'audit' && <AuditLogsModule isAdmin={isAdmin} />}

              {active === 'settings' && (
                <SystemSettingsModule
                  providerStatus={providerStatus}
                  onOpenClassicSettings={() => {
                    onClose();
                    onOpenClassicSettings();
                  }}
                  onAccountDeleted={() => {
                    onClose();
                    onAccountDeleted?.();
                  }}
                />
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
};
