import React, { useEffect, useState } from 'react';
import { Lock, RefreshCw, Save, Shield, UserCheck, UserX } from 'lucide-react';
import type {
  AdminAuditLogRecord,
  AdminUserSummary,
  ApiUsageMetric,
  OrganizationRecord,
  ProviderStatus,
  SecurityEventRecord,
  UserRole,
} from '../../types/geo.ts';
import {
  adminUpdateUser,
  fetchAdminApiUsage,
  fetchAdminAuditLogs,
  fetchAdminSecurityEvents,
  fetchAdminUsers,
} from '../../lib/api.ts';
import {
  deleteMyAccount,
  fetchOrganization,
  fetchSystemHealth,
  purgeRetentionData,
  updateOrganization,
} from '../../lib/platformApi.ts';

export const UsersAndRolesModule: React.FC<{ isAdmin: boolean }> = ({ isAdmin }) => {
  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    if (!isAdmin) return;
    setLoading(true);
    setError(null);
    try {
      setUsers(await fetchAdminUsers());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load users.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [isAdmin]);

  if (!isAdmin) {
    return (
      <div className="rounded-xl border border-white/10 bg-slate-900/40 p-8 text-center">
        <Lock className="mx-auto mb-2 h-6 w-6 text-slate-400" />
        <p className="text-sm font-medium text-white">Administrator access required</p>
        <p className="mt-1 text-xs text-slate-400">
          Role management and account suspension controls are enforced server-side and restricted to administrators.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-white">User and Role Management</h2>
          <p className="text-xs text-slate-400">
            Manage RBAC permissions (`user`, `analyst`, `admin`) and account access states with full audit trails.
          </p>
        </div>
        <button
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{error}</div>
      )}

      {loading ? (
        <p className="text-xs text-slate-400">Loading user directory...</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-white/10">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/10 bg-white/[0.03] text-slate-400">
              <tr>
                <th className="px-4 py-2.5 font-medium">Account</th>
                <th className="px-3 py-2.5 font-medium">Role</th>
                <th className="px-3 py-2.5 font-medium">Status</th>
                <th className="px-3 py-2.5 font-medium">Verified</th>
                <th className="px-3 py-2.5 font-medium">Last Login</th>
                <th className="px-4 py-2.5 font-medium text-right">Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {users.map((u) => (
                <tr key={u.id} className="hover:bg-white/[0.03]">
                  <td className="px-4 py-3">
                    <div className="font-medium text-white">{u.displayName || 'User'}</div>
                    <div className="font-mono text-[11px] text-slate-400">{u.email}</div>
                  </td>
                  <td className="px-3 py-3">
                    <select
                      value={u.role}
                      onChange={async (e) => {
                        setError(null);
                        try {
                          await adminUpdateUser(u.id, { role: e.target.value as UserRole });
                          void load();
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'Role update failed.');
                        }
                      }}
                      className="rounded-md border border-white/10 bg-slate-950/80 px-2 py-1 text-xs text-slate-200"
                    >
                      <option value="user">User</option>
                      <option value="analyst">Analyst</option>
                      <option value="admin">Admin</option>
                    </select>
                  </td>
                  <td className={`px-3 py-3 font-medium capitalize ${u.accountStatus === 'active' ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {u.accountStatus}
                  </td>
                  <td className="px-3 py-3 text-slate-300">{u.emailVerified ? 'Yes' : 'No'}</td>
                  <td className="px-3 py-3 font-mono text-[11px] text-slate-400 tabular-nums">
                    {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : 'Never'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={async () => {
                        setError(null);
                        try {
                          await adminUpdateUser(u.id, {
                            accountStatus: u.accountStatus === 'active' ? 'suspended' : 'active',
                          });
                          void load();
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'Status update failed.');
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-white/10 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/10"
                    >
                      {u.accountStatus === 'active' ? (
                        <>
                          <UserX className="h-3.5 w-3.5 text-rose-400" /> Suspend
                        </>
                      ) : (
                        <>
                          <UserCheck className="h-3.5 w-3.5 text-emerald-400" /> Restore
                        </>
                      )}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export const AuditLogsModule: React.FC<{ isAdmin: boolean }> = ({ isAdmin }) => {
  const [logs, setLogs] = useState<AdminAuditLogRecord[]>([]);
  const [events, setEvents] = useState<SecurityEventRecord[]>([]);
  const [metrics, setMetrics] = useState<ApiUsageMetric[]>([]);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    if (!isAdmin) return;
    setLoading(true);
    try {
      const [l, e, m] = await Promise.all([
        fetchAdminAuditLogs(),
        fetchAdminSecurityEvents(),
        fetchAdminApiUsage(),
      ]);
      setLogs(l);
      setEvents(e);
      setMetrics(m);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [isAdmin]);

  if (!isAdmin) {
    return (
      <div className="rounded-xl border border-white/10 bg-slate-900/40 p-8 text-center">
        <Shield className="mx-auto mb-2 h-6 w-6 text-slate-400" />
        <p className="text-sm font-medium text-white">Administrator access required</p>
        <p className="mt-1 text-xs text-slate-400">
          Organization-wide audit trails and API usage telemetry are restricted to authorized administrators. View your personal activity in Security Centre.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-white">Audit Logs & API Usage</h2>
          <p className="text-xs text-slate-400">
            Immutable administrative audit records, security events, and masked API usage counters.
          </p>
        </div>
        <button
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </button>
      </div>

      {loading ? (
        <p className="text-xs text-slate-400">Loading audit logs...</p>
      ) : (
        <>
          <div className="space-y-2">
            <h3 className="text-sm font-medium text-slate-200">Admin Audit Trail ({logs.length})</h3>
            {logs.length === 0 ? (
              <p className="text-xs text-slate-500">No administrative role or suspension changes recorded yet.</p>
            ) : (
              <div className="space-y-1.5 rounded-xl border border-white/10 bg-slate-900/40 p-3 text-xs">
                {logs.map((l) => (
                  <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-1.5 last:border-b-0 last:pb-0">
                    <span className="text-slate-200">
                      {l.action} · {l.actorEmailMasked} → {l.targetLabel || 'system'}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                      {new Date(l.createdAt).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <h3 className="mb-2 text-sm font-medium text-slate-200">Recent Security Events ({events.length})</h3>
              <div className="max-h-72 space-y-2 overflow-y-auto rounded-xl border border-white/10 bg-slate-900/40 p-3 text-xs">
                {events.map((e) => (
                  <div key={e.id} className="border-b border-white/[0.06] pb-2 last:border-b-0 last:pb-0">
                    <div className="flex items-center justify-between">
                      <span className={e.severity === 'critical' ? 'text-rose-400' : e.severity === 'warning' ? 'text-amber-400' : 'text-blue-300'}>
                        {e.eventType}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                        {new Date(e.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <p className="mt-0.5 text-slate-300">{e.summary}</p>
                    <p className="mt-0.5 font-mono text-[10px] text-slate-500">
                      {e.actorLabel} · IP {e.ipMasked}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <h3 className="mb-2 text-sm font-medium text-slate-200">API Usage Summary</h3>
              <div className="max-h-72 overflow-y-auto rounded-xl border border-white/10 bg-slate-900/40">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-white/10 text-slate-400">
                    <tr>
                      <th className="px-3 py-2 font-medium">Group</th>
                      <th className="px-3 py-2 font-medium">Method</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                      <th className="px-3 py-2 font-medium text-right">Requests</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {metrics.map((m, i) => (
                      <tr key={i}>
                        <td className="px-3 py-2 text-slate-200">{m.routeGroup}</td>
                        <td className="px-3 py-2 font-mono text-slate-400">{m.method}</td>
                        <td className="px-3 py-2 font-mono text-slate-400">{m.statusBucket}</td>
                        <td className="px-3 py-2 text-right font-mono text-white tabular-nums">{m.requestCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export const SystemSettingsModule: React.FC<{
  providerStatus: ProviderStatus;
  onOpenClassicSettings: () => void;
  onAccountDeleted?: () => void;
}> = ({ providerStatus, onOpenClassicSettings, onAccountDeleted }) => {
  const [org, setOrg] = useState<OrganizationRecord | null>(null);
  const [name, setName] = useState('');
  const [retentionDays, setRetentionDays] = useState(30);
  const [health, setHealth] = useState<{
    ok: boolean;
    database: string;
    postgis: string;
    wsClients: number;
    uptimeSec: number;
  } | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [purgeMsg, setPurgeMsg] = useState<string | null>(null);
  const [purging, setPurging] = useState(false);
  const [deleteText, setDeleteText] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    fetchOrganization()
      .then((o) => {
        setOrg(o);
        setName(o.name);
        setRetentionDays(o.retentionDays);
      })
      .catch(() => {});
    fetchSystemHealth().then(setHealth).catch(() => {});
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavedMsg(null);
    try {
      const updated = await updateOrganization({ name, retentionDays });
      setOrg(updated);
      setSavedMsg('Workspace settings saved to PostgreSQL.');
    } catch (err) {
      setSavedMsg(err instanceof Error ? err.message : 'Save failed.');
    }
  };

  return (
    <div className="max-w-2xl space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-white">System Settings</h2>
        <p className="text-xs text-slate-400">
          Organization preferences, data retention policies, and live integration readiness.
        </p>
      </div>

      <form onSubmit={handleSave} className="space-y-4 rounded-xl border border-white/10 bg-slate-900/40 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1.5 text-xs text-slate-300">
            <span>Organization / Workspace name</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-lg border border-white/10 bg-slate-950/80 px-3 py-2 text-xs text-white focus:border-blue-500/60 focus:outline-none"
            />
          </label>
          <label className="space-y-1.5 text-xs text-slate-300">
            <span>Location history retention (days)</span>
            <input
              type="number"
              min={1}
              max={365}
              value={retentionDays}
              onChange={(e) => setRetentionDays(Number(e.target.value))}
              className="w-full rounded-lg border border-white/10 bg-slate-950/80 px-3 py-2 font-mono text-xs text-white tabular-nums focus:border-blue-500/60 focus:outline-none"
            />
          </label>
        </div>
        {org && <p className="font-mono text-[11px] text-slate-500">Workspace ID: {org.slug}</p>}
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-500"
          >
            <Save className="h-3.5 w-3.5" /> Save Settings
          </button>
          <button
            type="button"
            disabled={purging}
            onClick={async () => {
              setPurging(true);
              setPurgeMsg(null);
              try {
                const res = await purgeRetentionData();
                setPurgeMsg(
                  `Purged ${res.deviceLocationsDeleted} device records and ${res.userHistoryDeleted} user history points older than ${res.retentionDays}d.`,
                );
              } catch (err) {
                setPurgeMsg(err instanceof Error ? err.message : 'Retention purge failed.');
              } finally {
                setPurging(false);
              }
            }}
            className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200 hover:bg-amber-500/20 disabled:opacity-50"
          >
            {purging ? 'Purging...' : 'Enforce Retention Now'}
          </button>
          <button
            type="button"
            onClick={onOpenClassicSettings}
            className="rounded-lg border border-white/10 bg-white/5 px-3.5 py-2 text-xs text-slate-200 hover:bg-white/10"
          >
            Map & Display Preferences
          </button>
        </div>
        {savedMsg && <p className="text-xs text-emerald-300">{savedMsg}</p>}
        {purgeMsg && <p className="text-xs text-amber-200">{purgeMsg}</p>}
      </form>

      <div className="rounded-xl border border-white/10 bg-slate-900/40 p-5 text-xs">
        <div className="mb-3 font-medium text-slate-200">Infrastructure & External Integrations</div>
        <div className="space-y-2 text-slate-300">
          <div className="flex items-center justify-between border-b border-white/[0.06] pb-1.5">
            <span>PostgreSQL Database</span>
            <span className={health?.database === 'connected' ? 'text-emerald-400' : 'text-amber-400'}>
              {health?.database ?? 'Checking...'}
            </span>
          </div>
          <div className="flex items-center justify-between border-b border-white/[0.06] pb-1.5">
            <span>PostGIS Spatial Engine</span>
            <span className={health?.postgis === 'enabled' ? 'text-emerald-400' : 'text-amber-400'}>
              {health?.postgis ?? 'Checking...'}
            </span>
          </div>
          <div className="flex items-center justify-between border-b border-white/[0.06] pb-1.5">
            <span>WebSocket Clients Connected</span>
            <span className="font-mono tabular-nums text-white">{health?.wsClients ?? 0}</span>
          </div>
          <div className="flex items-center justify-between border-b border-white/[0.06] pb-1.5">
            <span>Mapillary 360° Street Imagery (`MAPILLARY_ACCESS_TOKEN`)</span>
            <span className={providerStatus.mapillaryConfigured ? 'text-emerald-400' : 'text-slate-400'}>
              {providerStatus.mapillaryConfigured ? 'Configured' : 'Optional (Wikimedia fallback active)'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>Commercial Traffic Flow (TRAFFIC_TILE_URL)</span>
            <span className={providerStatus.trafficConfigured ? 'text-emerald-400' : 'text-slate-400'}>
              {providerStatus.trafficConfigured ? 'Configured (server proxy)' : 'Optional (not set)'}
            </span>
          </div>
        </div>
      </div>

      <div className="space-y-3 rounded-xl border border-rose-500/25 bg-rose-500/[0.04] p-5 text-xs">
        <div className="font-medium text-rose-200">Account & Data Removal</div>
        <p className="text-slate-400">
          Permanently remove your OMNIVEX account, registered devices, consent logs, geofence zones, alerts, and retained location history. This action cannot be undone.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={deleteText}
            onChange={(e) => setDeleteText(e.target.value)}
            placeholder="Type DELETE to confirm"
            className="w-52 rounded-lg border border-rose-500/30 bg-slate-950/80 px-3 py-2 font-mono text-xs text-white placeholder:text-slate-500 focus:border-rose-400 focus:outline-none"
          />
          <button
            type="button"
            disabled={deleteText.trim() !== 'DELETE' || deletingAccount}
            onClick={async () => {
              setDeletingAccount(true);
              setDeleteError(null);
              try {
                await deleteMyAccount();
                onAccountDeleted?.();
              } catch (err) {
                setDeleteError(err instanceof Error ? err.message : 'Account deletion failed.');
              } finally {
                setDeletingAccount(false);
              }
            }}
            className="rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-40"
          >
            {deletingAccount ? 'Deleting...' : 'Delete Account & All Data'}
          </button>
        </div>
        {deleteError && <p className="text-rose-300">{deleteError}</p>}
      </div>
    </div>
  );
};
