import React, { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Bell,
  BellRing,
  CheckCheck,
  Clock,
  Download,
  MapPin,
  Plus,
  RotateCcw,
  Save,
  Send,
  Shield,
  Trash2,
} from 'lucide-react';
import type {
  AlertRulesRecord,
  GeofenceEventRecord,
  GeofenceZoneRecord,
  PlatformAnalytics,
  RegisteredDeviceRecord,
  SecurityAlertRecord,
} from '../../types/geo.ts';
import {
  ackAlert,
  ackAllAlerts,
  updateAlertWorkflow,
  createZone,
  deleteZone,
  downloadActivityReportCsv,
  fetchAlertRules,
  fetchDevicesInZone,
  saveAlertRules,
  testAlertWebhook,
  toggleZoneActive,
} from '../../lib/platformApi.ts';

export const GeofenceManagerModule: React.FC<{
  zones: GeofenceZoneRecord[];
  mapCenter: { lat: number; lng: number };
  draftPolygon?: { geometryJson: string; centerLat: number; centerLng: number } | null;
  onClearDraftPolygon?: () => void;
  onStartDrawPolygon?: () => void;
  onRefresh: () => void;
  onJumpToLocation: (lat: number, lng: number, label: string) => void;
}> = ({
  zones,
  mapCenter,
  draftPolygon,
  onClearDraftPolygon,
  onStartDrawPolygon,
  onRefresh,
  onJumpToLocation,
}) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [zoneType, setZoneType] = useState<'circle' | 'polygon'>(
    draftPolygon ? 'polygon' : 'circle',
  );
  const [centerLat, setCenterLat] = useState(
    (draftPolygon ? draftPolygon.centerLat : mapCenter.lat).toFixed(4),
  );
  const [centerLng, setCenterLng] = useState(
    (draftPolygon ? draftPolygon.centerLng : mapCenter.lng).toFixed(4),
  );
  const [radiusM, setRadiusM] = useState(1500);
  const [polygonJson, setPolygonJson] = useState(draftPolygon?.geometryJson ?? '');
  const [color, setColor] = useState('#3b82f6');
  const [alertOnEnter, setAlertOnEnter] = useState(true);
  const [alertOnExit, setAlertOnExit] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [zoneDevices, setZoneDevices] = useState<{ zoneId: number; list: RegisteredDeviceRecord[] } | null>(null);

  React.useEffect(() => {
    if (draftPolygon) {
      setZoneType('polygon');
      setCenterLat(draftPolygon.centerLat.toFixed(4));
      setCenterLng(draftPolygon.centerLng.toFixed(4));
      setPolygonJson(draftPolygon.geometryJson);
    }
  }, [draftPolygon]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const lat = Number(centerLat);
    const lng = Number(centerLng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      setError('Enter valid latitude and longitude values.');
      return;
    }
    setSubmitting(true);
    try {
      await createZone({
        name,
        description,
        zoneType,
        centerLat: lat,
        centerLng: lng,
        radiusM: zoneType === 'circle' ? radiusM : null,
        geometryJson: zoneType === 'polygon' ? polygonJson : null,
        color,
        alertOnEnter,
        alertOnExit,
      });
      setName('');
      setDescription('');
      setPolygonJson('');
      onClearDraftPolygon?.();
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create monitoring zone.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleInspect = async (zone: GeofenceZoneRecord) => {
    try {
      const list = await fetchDevicesInZone(zone.id);
      setZoneDevices({ zoneId: zone.id, list });
    } catch {
      setZoneDevices({ zoneId: zone.id, list: [] });
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-white">Geofence Manager</h2>
        <p className="text-xs text-slate-400">
          Circle and polygon monitoring zones evaluated server-side using PostgreSQL PostGIS spatial functions (`ST_DWithin` / `ST_Covers`).
        </p>
      </div>

      <form onSubmit={handleCreate} className="space-y-4 rounded-xl border border-white/10 bg-slate-900/40 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-medium text-slate-200">Create Monitoring Zone</div>
          <div className="flex flex-wrap items-center gap-3">
            {onStartDrawPolygon && (
              <button
                type="button"
                onClick={onStartDrawPolygon}
                className="rounded-md border border-blue-500/35 bg-blue-600/15 px-2.5 py-1 text-xs font-medium text-blue-200 hover:bg-blue-600/25"
              >
                Draw polygon on globe
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setCenterLat(mapCenter.lat.toFixed(4));
                setCenterLng(mapCenter.lng.toFixed(4));
              }}
              className="text-xs text-blue-400 hover:text-blue-300"
            >
              Use current map center
            </button>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <input
            required
            minLength={2}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Zone name (e.g. HQ Perimeter)"
            className="rounded-lg border border-white/10 bg-slate-950/80 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
          />
          <select
            value={zoneType}
            onChange={(e) => setZoneType(e.target.value as 'circle' | 'polygon')}
            className="rounded-lg border border-white/10 bg-slate-950/80 px-3 py-2 text-xs text-white focus:border-blue-500/60 focus:outline-none"
          >
            <option value="circle">Circular zone</option>
            <option value="polygon">Polygon GeoJSON zone</option>
          </select>
          <input
            value={centerLat}
            onChange={(e) => setCenterLat(e.target.value)}
            placeholder="Center latitude"
            className="rounded-lg border border-white/10 bg-slate-950/80 px-3 py-2 font-mono text-xs text-white tabular-nums focus:border-blue-500/60 focus:outline-none"
          />
          <input
            value={centerLng}
            onChange={(e) => setCenterLng(e.target.value)}
            placeholder="Center longitude"
            className="rounded-lg border border-white/10 bg-slate-950/80 px-3 py-2 font-mono text-xs text-white tabular-nums focus:border-blue-500/60 focus:outline-none"
          />
        </div>

        {zoneType === 'circle' ? (
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
            <label className="flex flex-1 min-w-[200px] items-center gap-3">
              <span className="whitespace-nowrap">Radius</span>
              <input
                type="range"
                min={100}
                max={50000}
                step={100}
                value={radiusM}
                onChange={(e) => setRadiusM(Number(e.target.value))}
                className="flex-1 accent-blue-500"
              />
              <span className="w-20 text-right font-mono tabular-nums">
                {radiusM >= 1000 ? `${(radiusM / 1000).toFixed(1)} km` : `${radiusM} m`}
              </span>
            </label>
            <label className="flex items-center gap-2">
              <span>Color</span>
              <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="h-7 w-9 rounded bg-transparent" />
            </label>
          </div>
        ) : (
          <textarea
            value={polygonJson}
            onChange={(e) => setPolygonJson(e.target.value)}
            rows={3}
            placeholder='{"type":"Polygon","coordinates":[[[-122.42,37.77],[-122.40,37.77],[-122.40,37.79],[-122.42,37.79],[-122.42,37.77]]]}'
            className="w-full rounded-lg border border-white/10 bg-slate-950/80 px-3 py-2 font-mono text-[11px] text-white placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
          />
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
            <label className="inline-flex items-center gap-1.5">
              <input type="checkbox" checked={alertOnEnter} onChange={(e) => setAlertOnEnter(e.target.checked)} className="accent-blue-500" />
              Alert on enter
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input type="checkbox" checked={alertOnExit} onChange={(e) => setAlertOnExit(e.target.checked)} className="accent-blue-500" />
              Alert on exit
            </label>
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" /> {submitting ? 'Saving...' : 'Create Zone'}
          </button>
        </div>
        {error && <p className="text-xs text-rose-300">{error}</p>}
      </form>

      {zones.length === 0 ? (
        <div className="rounded-xl border border-white/10 bg-slate-900/40 px-6 py-8 text-center text-xs text-slate-400">
          No monitoring zones created yet. Add a circle or polygon zone above to trigger automated PostGIS alerts.
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {zones.map((z) => (
            <div key={z.id} className="space-y-2.5 rounded-xl border border-white/10 bg-slate-900/40 p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: z.color }} />
                    <span className="text-sm font-semibold text-white">{z.name}</span>
                  </div>
                  <div className="mt-0.5 text-xs text-slate-400">
                    {z.zoneType === 'circle'
                      ? `Circle · ${z.radiusM ? `${Math.round(z.radiusM)} m radius` : ''}`
                      : 'Polygon boundary'}{' '}
                    · {z.devicesInsideCount ?? 0} inside
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => onJumpToLocation(z.centerLat, z.centerLng, z.name)}
                    className="rounded-md border border-white/10 p-1.5 text-blue-300 hover:bg-blue-500/10"
                    title="View on globe"
                  >
                    <MapPin className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={() => void toggleZoneActive(z.id, !z.isActive).then(onRefresh)}
                    className="rounded-md border border-white/10 px-2 py-1 text-[11px] text-slate-200 hover:bg-white/10"
                  >
                    {z.isActive ? 'Pause' : 'Resume'}
                  </button>
                  <button
                    onClick={() => void deleteZone(z.id).then(onRefresh)}
                    className="rounded-md border border-rose-500/20 p-1.5 text-rose-300 hover:bg-rose-500/10"
                    title="Delete zone"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span className="font-mono tabular-nums">
                  {z.centerLat.toFixed(4)}, {z.centerLng.toFixed(4)}
                </span>
                <button onClick={() => void handleInspect(z)} className="text-blue-400 hover:text-blue-300">
                  Check devices inside
                </button>
              </div>
              {zoneDevices && zoneDevices.zoneId === z.id && (
                <div className="border-t border-white/[0.06] pt-2 text-xs text-slate-300">
                  {zoneDevices.list.length === 0
                    ? 'No enrolled devices currently inside this zone.'
                    : zoneDevices.list.map((d) => `${d.name} (${d.deviceUid})`).join(', ')}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const GeographicMonitoringModule: React.FC<{
  zones: GeofenceZoneRecord[];
  events: GeofenceEventRecord[];
  onJumpToLocation: (lat: number, lng: number, label: string) => void;
}> = ({ zones, events, onJumpToLocation }) => {
  const [downloading, setDownloading] = useState(false);

  const handleExport = async () => {
    setDownloading(true);
    try {
      await downloadActivityReportCsv();
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-white">Geographic Monitoring</h2>
          <p className="text-xs text-slate-400">
            Active boundary occupancy and historical geofence enter/exit telemetry from PostGIS.
          </p>
        </div>
        <button
          onClick={() => void handleExport()}
          disabled={downloading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/10 disabled:opacity-50"
        >
          <Download className="h-3.5 w-3.5" /> {downloading ? 'Exporting...' : 'Download CSV Report'}
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {zones.length === 0 ? (
          <div className="col-span-full rounded-xl border border-white/10 bg-slate-900/40 p-6 text-center text-xs text-slate-400">
            Create monitoring zones in Geofence Manager to track live zone occupancy.
          </div>
        ) : (
          zones.map((z) => (
            <div key={z.id} className="rounded-xl border border-white/10 bg-slate-900/40 p-4">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-white">{z.name}</span>
                <span className="font-mono text-xs text-blue-300 tabular-nums">
                  {z.devicesInsideCount ?? 0} devices
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-400">
                {z.isActive ? 'Monitoring active' : 'Paused'} · {z.zoneType}
              </p>
            </div>
          ))
        )}
      </div>

      <div>
        <h3 className="mb-2 text-sm font-medium text-slate-200">Historical Zone Activity</h3>
        {events.length === 0 ? (
          <div className="rounded-xl border border-white/10 bg-slate-900/40 p-6 text-center text-xs text-slate-400">
            No geofence enter or exit transitions have been recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-white/10">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/10 bg-white/[0.03] text-slate-400">
                <tr>
                  <th className="px-4 py-2 font-medium">Event</th>
                  <th className="px-3 py-2 font-medium">Device</th>
                  <th className="px-3 py-2 font-medium">Zone</th>
                  <th className="px-3 py-2 font-medium">Coordinates</th>
                  <th className="px-4 py-2 font-medium text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {events.map((ev) => (
                  <tr key={ev.id} className="hover:bg-white/[0.03]">
                    <td className={`px-4 py-2.5 font-medium capitalize ${ev.eventType === 'enter' ? 'text-emerald-400' : 'text-amber-400'}`}>
                      {ev.eventType}
                    </td>
                    <td className="px-3 py-2.5 text-white">{ev.deviceName || ev.deviceUid}</td>
                    <td className="px-3 py-2.5 text-slate-300">{ev.zoneName}</td>
                    <td className="px-3 py-2.5">
                      <button
                        onClick={() => onJumpToLocation(ev.lat, ev.lng, `${ev.deviceName} · ${ev.zoneName}`)}
                        className="font-mono text-[11px] text-blue-300 hover:underline tabular-nums"
                      >
                        {ev.lat.toFixed(4)}, {ev.lng.toFixed(4)}
                      </button>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-[11px] text-slate-400 tabular-nums">
                      {new Date(ev.triggeredAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export const LocationAnalyticsModule: React.FC<{
  analytics: PlatformAnalytics | null;
}> = ({ analytics }) => {
  if (!analytics) {
    return <p className="text-xs text-slate-400">Loading real-time PostgreSQL analytics...</p>;
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-white">Location Analytics</h2>
        <p className="text-xs text-slate-400">
          Computed directly from stored PostgreSQL location reports and PostGIS geofence events.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-white/10 bg-slate-900/40 p-4">
          <div className="text-xs text-slate-400">Reports (7d)</div>
          <div className="mt-1 font-mono text-xl font-semibold text-white tabular-nums">
            {analytics.summary.totalReports7d}
          </div>
        </div>
        <div className="rounded-xl border border-white/10 bg-slate-900/40 p-4">
          <div className="text-xs text-slate-400">Geofence events (7d)</div>
          <div className="mt-1 font-mono text-xl font-semibold text-white tabular-nums">
            {analytics.summary.totalGeofenceEvents7d}
          </div>
        </div>
        <div className="rounded-xl border border-white/10 bg-slate-900/40 p-4">
          <div className="text-xs text-slate-400">Reporting devices (24h)</div>
          <div className="mt-1 font-mono text-xl font-semibold text-white tabular-nums">
            {analytics.summary.reportingDevices24h}
          </div>
        </div>
        <div className="rounded-xl border border-white/10 bg-slate-900/40 p-4">
          <div className="text-xs text-slate-400">Avg. GPS accuracy</div>
          <div className="mt-1 font-mono text-xl font-semibold text-white tabular-nums">
            {analytics.summary.averageAccuracyM !== null ? `${analytics.summary.averageAccuracyM} m` : '—'}
          </div>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-white/10 bg-slate-900/40 p-4">
          <div className="mb-3 text-xs font-medium text-slate-300">Location Reports (Last 24 Hours, UTC)</div>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={analytics.hourlyReports}>
                <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                <XAxis dataKey="hour" tick={{ fill: '#94a3b8', fontSize: 10 }} interval={3} />
                <YAxis allowDecimals={false} tick={{ fill: '#94a3b8', fontSize: 10 }} />
                <Tooltip
                  contentStyle={{ background: '#0b1220', border: '1px solid rgba(255,255,255,0.1)', fontSize: 12 }}
                />
                <Area type="monotone" dataKey="reports" stroke="#3b82f6" fill="#3b82f6" fillOpacity={0.2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-white/10 bg-slate-900/40 p-4">
          <div className="mb-3 text-xs font-medium text-slate-300">Geofence Enter / Exit Events (7 Days)</div>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={analytics.geofenceActivity}>
                <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                <XAxis dataKey="day" tick={{ fill: '#94a3b8', fontSize: 10 }} />
                <YAxis allowDecimals={false} tick={{ fill: '#94a3b8', fontSize: 10 }} />
                <Tooltip
                  contentStyle={{ background: '#0b1220', border: '1px solid rgba(255,255,255,0.1)', fontSize: 12 }}
                />
                <Bar dataKey="enter" name="Enter" fill="#10b981" radius={[3, 3, 0, 0]} />
                <Bar dataKey="exit" name="Exit" fill="#f59e0b" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-white/10 bg-slate-900/40 p-4">
          <div className="mb-3 text-xs font-medium text-slate-300">Registered Devices by Category</div>
          {analytics.categoryBreakdown.length === 0 ? (
            <p className="text-xs text-slate-500">No registered devices yet.</p>
          ) : (
            <div className="h-44 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics.categoryBreakdown}>
                  <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                  <XAxis dataKey="category" tick={{ fill: '#94a3b8', fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fill: '#94a3b8', fontSize: 10 }} />
                  <Tooltip
                    contentStyle={{ background: '#0b1220', border: '1px solid rgba(255,255,255,0.1)', fontSize: 12 }}
                  />
                  <Bar dataKey="count" fill="#60a5fa" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
        <div className="rounded-xl border border-white/10 bg-slate-900/40 p-4">
          <div className="mb-3 text-xs font-medium text-slate-300">Current Zone Occupancy</div>
          {analytics.zoneOccupancy.length === 0 ? (
            <p className="text-xs text-slate-500">No geofence zones configured.</p>
          ) : (
            <div className="space-y-2 text-xs">
              {analytics.zoneOccupancy.map((z) => (
                <div key={z.zoneId} className="flex items-center justify-between border-b border-white/[0.06] pb-1.5">
                  <span className="text-slate-200">{z.zoneName}</span>
                  <span className="font-mono text-slate-300 tabular-nums">{z.devicesInside} inside</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export const AlertManagementModule: React.FC<{
  alerts: SecurityAlertRecord[];
  onRefresh: () => void;
}> = ({ alerts, onRefresh }) => {
  const [filter, setFilter] = useState<'all' | 'open' | 'snoozed' | 'resolved'>('all');
  const [rules, setRules] = useState<AlertRulesRecord | null>(null);
  const [webhookInput, setWebhookInput] = useState('');
  const [speedKmh, setSpeedKmh] = useState(126);
  const [ruleStatus, setRuleStatus] = useState<string | null>(null);
  const [ruleError, setRuleError] = useState<string | null>(null);
  const [savingRules, setSavingRules] = useState(false);
  const [testingWebhook, setTestingWebhook] = useState(false);
  const [resolvingId, setResolvingId] = useState<number | null>(null);
  const [resolutionDraft, setResolutionDraft] = useState('');
  const [browserNotifsOn, setBrowserNotifsOn] = useState<boolean>(() => {
    try {
      return (
        typeof window !== 'undefined' &&
        'Notification' in window &&
        window.Notification.permission === 'granted' &&
        window.localStorage.getItem('omnivex_browser_notifications') === '1'
      );
    } catch {
      return false;
    }
  });

  const effectiveStatus = (a: SecurityAlertRecord): 'open' | 'snoozed' | 'resolved' => {
    if (a.workflowStatus === 'snoozed' && a.snoozedUntil) {
      if (new Date(a.snoozedUntil).getTime() <= Date.now()) return 'open';
      return 'snoozed';
    }
    if (a.workflowStatus === 'resolved' || a.acknowledged) return 'resolved';
    return 'open';
  };

  const counts = {
    all: alerts.length,
    open: alerts.filter((a) => effectiveStatus(a) === 'open').length,
    snoozed: alerts.filter((a) => effectiveStatus(a) === 'snoozed').length,
    resolved: alerts.filter((a) => effectiveStatus(a) === 'resolved').length,
  };
  const shown =
    filter === 'all' ? alerts : alerts.filter((a) => effectiveStatus(a) === filter);

  const toggleBrowserNotifications = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setRuleError('Browser notifications are not supported on this device.');
      return;
    }
    if (browserNotifsOn) {
      window.localStorage.setItem('omnivex_browser_notifications', '0');
      setBrowserNotifsOn(false);
      setRuleStatus('Browser push notifications disabled.');
      return;
    }
    const perm =
      window.Notification.permission === 'granted'
        ? 'granted'
        : await window.Notification.requestPermission();
    if (perm === 'granted') {
      window.localStorage.setItem('omnivex_browser_notifications', '1');
      setBrowserNotifsOn(true);
      setRuleStatus('Browser push notifications enabled for incoming alerts.');
    } else {
      setRuleError('Notification permission was denied in your browser settings.');
    }
  };

  useEffect(() => {
    fetchAlertRules()
      .then((r) => {
        setRules(r);
        setWebhookInput(r.webhookUrl ?? '');
        setSpeedKmh(Math.round(r.maxSpeedMps * 3.6));
      })
      .catch(() => {});
  }, []);

  const handleSaveRules = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rules) return;
    setSavingRules(true);
    setRuleStatus(null);
    setRuleError(null);
    try {
      const updated = await saveAlertRules({
        lowBatteryEnabled: rules.lowBatteryEnabled,
        lowBatteryPct: rules.lowBatteryPct,
        offlineEnabled: rules.offlineEnabled,
        offlineMinutes: rules.offlineMinutes,
        speedEnabled: rules.speedEnabled,
        maxSpeedMps: Math.max(5, Math.min(200, speedKmh / 3.6)),
        webhookEnabled: rules.webhookEnabled,
        webhookUrl: webhookInput.trim() ? webhookInput.trim() : null,
      });
      setRules(updated);
      setWebhookInput(updated.webhookUrl ?? '');
      setRuleStatus('Alert rules saved to PostgreSQL.');
    } catch (err) {
      setRuleError(err instanceof Error ? err.message : 'Failed to save alert rules.');
    } finally {
      setSavingRules(false);
    }
  };

  const handleTestWebhook = async () => {
    setTestingWebhook(true);
    setRuleStatus(null);
    setRuleError(null);
    try {
      const res = await testAlertWebhook(webhookInput.trim() || undefined);
      setRuleStatus(`Test webhook delivered (HTTP ${res.status ?? 200}).`);
    } catch (err) {
      setRuleError(err instanceof Error ? err.message : 'Webhook test failed.');
    } finally {
      setTestingWebhook(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-white">Alert Management</h2>
          <p className="text-xs text-slate-400">
            Real-time geofence, low-battery, offline, and speed notifications via WebSockets and optional HTTPS webhooks.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-white/10 bg-slate-950/70 p-0.5 text-xs">
            {(
              [
                ['all', `All (${counts.all})`],
                ['open', `Open (${counts.open})`],
                ['snoozed', `Snoozed (${counts.snoozed})`],
                ['resolved', `Resolved (${counts.resolved})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`rounded-md px-2.5 py-1 whitespace-nowrap ${
                  filter === key ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void toggleBrowserNotifications()}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs whitespace-nowrap ${
              browserNotifsOn
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20'
                : 'border-white/10 bg-white/5 text-slate-200 hover:bg-white/10'
            }`}
          >
            <BellRing className="h-3.5 w-3.5" />
            {browserNotifsOn ? 'Push On' : 'Enable Push'}
          </button>
          <button
            onClick={() => void ackAllAlerts().then(onRefresh)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10 whitespace-nowrap"
          >
            <CheckCheck className="h-3.5 w-3.5" /> Resolve All
          </button>
        </div>
      </div>

      {rules && (
        <form onSubmit={handleSaveRules} className="space-y-4 rounded-xl border border-white/10 bg-slate-900/40 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-medium text-slate-200">Smart Alert Rules & Webhook Delivery</div>
            <span className="text-[11px] text-slate-500">60m cooldown per device and alert type</span>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <label className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-slate-950/60 px-3 py-2">
              <span className="inline-flex items-center gap-2 text-slate-200">
                <input
                  type="checkbox"
                  checked={rules.lowBatteryEnabled}
                  onChange={(e) => setRules({ ...rules, lowBatteryEnabled: e.target.checked })}
                  className="accent-blue-500"
                />
                Low battery (%)
              </span>
              <input
                type="number"
                min={5}
                max={50}
                value={rules.lowBatteryPct}
                onChange={(e) => setRules({ ...rules, lowBatteryPct: Number(e.target.value) })}
                className="w-14 rounded border border-white/10 bg-slate-900 px-1.5 py-0.5 text-right font-mono text-white tabular-nums"
              />
            </label>

            <label className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-slate-950/60 px-3 py-2">
              <span className="inline-flex items-center gap-2 text-slate-200">
                <input
                  type="checkbox"
                  checked={rules.offlineEnabled}
                  onChange={(e) => setRules({ ...rules, offlineEnabled: e.target.checked })}
                  className="accent-blue-500"
                />
                Offline (min)
              </span>
              <input
                type="number"
                min={5}
                max={1440}
                value={rules.offlineMinutes}
                onChange={(e) => setRules({ ...rules, offlineMinutes: Number(e.target.value) })}
                className="w-16 rounded border border-white/10 bg-slate-900 px-1.5 py-0.5 text-right font-mono text-white tabular-nums"
              />
            </label>

            <label className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-slate-950/60 px-3 py-2">
              <span className="inline-flex items-center gap-2 text-slate-200">
                <input
                  type="checkbox"
                  checked={rules.speedEnabled}
                  onChange={(e) => setRules({ ...rules, speedEnabled: e.target.checked })}
                  className="accent-blue-500"
                />
                Max speed (km/h)
              </span>
              <input
                type="number"
                min={18}
                max={720}
                value={speedKmh}
                onChange={(e) => setSpeedKmh(Number(e.target.value))}
                className="w-16 rounded border border-white/10 bg-slate-900 px-1.5 py-0.5 text-right font-mono text-white tabular-nums"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-2 text-slate-300">
              <input
                type="checkbox"
                checked={rules.webhookEnabled}
                onChange={(e) => setRules({ ...rules, webhookEnabled: e.target.checked })}
                className="accent-blue-500"
              />
              HTTPS Webhook
            </label>
            <input
              type="url"
              value={webhookInput}
              onChange={(e) => setWebhookInput(e.target.value)}
              placeholder="https://hooks.slack.com/services/... (HTTPS only)"
              className="min-w-[220px] flex-1 rounded-lg border border-white/10 bg-slate-950/80 px-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
            />
            <button
              type="button"
              disabled={testingWebhook || !webhookInput.trim()}
              onClick={() => void handleTestWebhook()}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" /> {testingWebhook ? 'Sending...' : 'Test'}
            </button>
            <button
              type="submit"
              disabled={savingRules}
              className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" /> {savingRules ? 'Saving...' : 'Save Rules'}
            </button>
          </div>

          {ruleStatus && <p className="text-emerald-300">{ruleStatus}</p>}
          {ruleError && <p className="text-rose-300">{ruleError}</p>}
        </form>
      )}

      {shown.length === 0 ? (
        <div className="rounded-xl border border-white/10 bg-slate-900/40 px-6 py-10 text-center">
          <Bell className="mx-auto mb-2 h-6 w-6 text-slate-500" />
          <p className="text-sm text-slate-300">No alerts to review</p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {shown.map((a) => {
            const st = effectiveStatus(a);
            return (
              <div
                key={a.id}
                className="space-y-2.5 rounded-xl border border-white/10 bg-slate-900/40 p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <Shield
                        className={`h-3.5 w-3.5 ${
                          a.severity === 'critical'
                            ? 'text-rose-400'
                            : a.severity === 'warning'
                              ? 'text-amber-400'
                              : 'text-blue-400'
                        }`}
                      />
                      <span className="font-semibold text-white">{a.title}</span>
                      <span className="text-slate-500">·</span>
                      <span className="capitalize text-slate-400">{a.severity}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium capitalize ${
                          st === 'resolved'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : st === 'snoozed'
                              ? 'bg-amber-500/15 text-amber-300'
                              : 'bg-blue-500/15 text-blue-300'
                        }`}
                      >
                        {st}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400">{a.message}</p>
                    <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                      {new Date(a.createdAt).toLocaleString()}
                      {st === 'snoozed' && a.snoozedUntil
                        ? ` · Snoozed until ${new Date(a.snoozedUntil).toLocaleTimeString()}`
                        : ''}
                    </div>
                    {a.resolutionNote && (
                      <p className="rounded-md border border-white/[0.06] bg-white/[0.03] px-2.5 py-1 text-[11px] text-slate-300">
                        Note: {a.resolutionNote}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {st !== 'resolved' && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            void updateAlertWorkflow(a.id, { status: 'snoozed', snoozeMinutes: 60 })
                              .then(onRefresh)
                              .catch((err) =>
                                setRuleError(err instanceof Error ? err.message : 'Snooze failed.'),
                              )
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200 hover:bg-amber-500/20"
                        >
                          <Clock className="h-3 w-3" /> 1h
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void updateAlertWorkflow(a.id, { status: 'snoozed', snoozeMinutes: 240 })
                              .then(onRefresh)
                              .catch((err) =>
                                setRuleError(err instanceof Error ? err.message : 'Snooze failed.'),
                              )
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200 hover:bg-amber-500/20"
                        >
                          <Clock className="h-3 w-3" /> 4h
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setResolvingId(resolvingId === a.id ? null : a.id);
                            setResolutionDraft('');
                          }}
                          className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/20"
                        >
                          Resolve
                        </button>
                      </>
                    )}
                    {st !== 'open' && (
                      <button
                        type="button"
                        onClick={() =>
                          void updateAlertWorkflow(a.id, { status: 'open' })
                            .then(onRefresh)
                            .catch((err) =>
                              setRuleError(err instanceof Error ? err.message : 'Reopen failed.'),
                            )
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] text-slate-300 hover:bg-white/10"
                      >
                        <RotateCcw className="h-3 w-3" /> Reopen
                      </button>
                    )}
                  </div>
                </div>
                {resolvingId === a.id && (
                  <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-2.5">
                    <input
                      value={resolutionDraft}
                      onChange={(e) => setResolutionDraft(e.target.value)}
                      placeholder="Optional resolution note (e.g. Verified charger plugged in)"
                      maxLength={280}
                      className="min-w-[200px] flex-1 rounded-lg border border-white/10 bg-slate-950/80 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        void updateAlertWorkflow(a.id, {
                          status: 'resolved',
                          resolutionNote: resolutionDraft.trim() || undefined,
                        })
                          .then(() => {
                            setResolvingId(null);
                            setResolutionDraft('');
                            onRefresh();
                          })
                          .catch((err) =>
                            setRuleError(err instanceof Error ? err.message : 'Resolve failed.'),
                          )
                      }
                      className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
                    >
                      Save &amp; Resolve
                    </button>
                    <button
                      type="button"
                      onClick={() => setResolvingId(null)}
                      className="rounded-lg border border-white/10 px-2.5 py-1.5 text-xs text-slate-400 hover:text-white"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
