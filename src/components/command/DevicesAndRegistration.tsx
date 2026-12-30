import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Crosshair,
  Download,
  KeyRound,
  Link2,
  MapPin,
  Pause,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  Route,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import type {
  DeviceCategory,
  DeviceLocationRecord,
  DevicePermissionRecord,
  DevicePermissionStatus,
  RegisteredDeviceRecord,
} from '../../types/geo.ts';
import {
  createDevicePairCode,
  createDeviceShareLink,
  deleteDeviceRecord,
  downloadDeviceTrack,
  fetchDeviceHistory,
  fetchDevicePermissions,
  fetchDeviceShareLinks,
  registerDevice,
  reportWithDeviceToken,
  revokeDevice,
  revokeDeviceShareLink,
  rotateDeviceCredential,
  setDeviceSharing,
  updateDeviceMeta,
  type DeviceShareLinkRecord,
} from '../../lib/platformApi.ts';
import {
  analyzeDeviceTrail,
  formatDistanceKm,
  formatDurationShort,
  type TrailPoint,
} from '../../lib/tripAnalytics.ts';

function formatRelative(iso: string | null): string {
  if (!iso) return 'Never';
  const diffSec = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86_400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}

function signalLabel(state: RegisteredDeviceRecord['signalState']): { text: string; cls: string } {
  switch (state) {
    case 'live':
      return { text: 'Live', cls: 'text-emerald-400' };
    case 'delayed':
      return { text: 'Delayed', cls: 'text-amber-400' };
    case 'offline':
      return { text: 'Offline', cls: 'text-slate-400' };
    case 'revoked':
      return { text: 'Revoked', cls: 'text-rose-400' };
    default:
      return { text: 'No signal', cls: 'text-slate-500' };
  }
}

export const DeviceIntelligenceModule: React.FC<{
  devices: RegisteredDeviceRecord[];
  onRefresh: () => void;
  onJumpToLocation: (lat: number, lng: number, label: string) => void;
  onPlotHistoryTrail?: (deviceName: string, points: TrailPoint[]) => void;
  onOpenRegister: () => void;
}> = ({ devices, onRefresh, onJumpToLocation, onPlotHistoryTrail, onOpenRegister }) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [groupFilter, setGroupFilter] = useState<string>('all');
  const [selected, setSelected] = useState<RegisteredDeviceRecord | null>(null);
  const [editGroup, setEditGroup] = useState('');
  const [editTags, setEditTags] = useState('');
  const [metaSaving, setMetaSaving] = useState(false);
  const [historyRangeHours, setHistoryRangeHours] = useState<number>(24);
  const [history, setHistory] = useState<DeviceLocationRecord[]>([]);
  const [permissions, setPermissions] = useState<DevicePermissionRecord[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [rotatedToken, setRotatedToken] = useState<string | null>(null);
  const [pairingSession, setPairingSession] = useState<{
    code: string;
    expiresAt: string;
    deviceId: number;
    deviceName: string;
    deviceUid: string;
  } | null>(null);
  const [pairingLoading, setPairingLoading] = useState(false);
  const [showShareLinks, setShowShareLinks] = useState(false);
  const [shareLinks, setShareLinks] = useState<DeviceShareLinkRecord[]>([]);
  const [shareLoading, setShareLoading] = useState(false);
  const [newShareLabel, setNewShareLabel] = useState('');
  const [newShareHours, setNewShareHours] = useState<number>(24);
  const [newShareTrail, setNewShareTrail] = useState(true);
  const [justCreatedShareUrl, setJustCreatedShareUrl] = useState<string | null>(null);
  const [copiedShareUrl, setCopiedShareUrl] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const availableGroups = useMemo(() => {
    const set = new Set<string>();
    for (const d of devices) {
      if (d.groupName) set.add(d.groupName);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [devices]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return devices.filter((d) => {
      if (statusFilter !== 'all' && d.signalState !== statusFilter) return false;
      if (categoryFilter !== 'all' && d.category !== categoryFilter) return false;
      if (groupFilter !== 'all' && d.groupName !== groupFilter) return false;
      if (!q) return true;
      return (
        d.name.toLowerCase().includes(q) ||
        d.deviceUid.toLowerCase().includes(q) ||
        d.platform.toLowerCase().includes(q) ||
        d.groupName.toLowerCase().includes(q) ||
        d.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [devices, search, statusFilter, categoryFilter, groupFilter]);

  const tripSummary = useMemo(() => analyzeDeviceTrail(history), [history]);

  const loadDeviceDetail = async (dev: RegisteredDeviceRecord, hours: number) => {
    setDetailLoading(true);
    setActionError(null);
    try {
      const [h, p] = await Promise.all([
        fetchDeviceHistory(dev.id, { hours: hours > 0 ? hours : undefined, limit: 250 }),
        fetchDevicePermissions(dev.id),
      ]);
      setHistory(h);
      setPermissions(p);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to load device records.');
    } finally {
      setDetailLoading(false);
    }
  };

  const inspectDevice = async (dev: RegisteredDeviceRecord) => {
    setSelected(dev);
    setEditGroup(dev.groupName || '');
    setEditTags((dev.tags || []).join(', '));
    setRotatedToken(null);
    setPairingSession(null);
    setShowShareLinks(false);
    setJustCreatedShareUrl(null);
    setShareLinks([]);
    await loadDeviceDetail(dev, historyRangeHours);
  };

  const handleSaveMeta = async (dev: RegisteredDeviceRecord) => {
    setActionError(null);
    setMetaSaving(true);
    try {
      const updated = await updateDeviceMeta(dev.id, {
        groupName: editGroup.trim(),
        tags: editTags,
      });
      setSelected(updated);
      setEditGroup(updated.groupName || '');
      setEditTags((updated.tags || []).join(', '));
      onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to save group and tags.');
    } finally {
      setMetaSaving(false);
    }
  };

  const handleToggleShareLinks = async (dev: RegisteredDeviceRecord) => {
    const next = !showShareLinks;
    setShowShareLinks(next);
    setPairingSession(null);
    setJustCreatedShareUrl(null);
    if (next) {
      setShareLoading(true);
      try {
        const list = await fetchDeviceShareLinks(dev.id);
        setShareLinks(list);
      } catch (err) {
        setActionError(err instanceof Error ? err.message : 'Failed to load share links.');
      } finally {
        setShareLoading(false);
      }
    }
  };

  const handleCreateShareLink = async (dev: RegisteredDeviceRecord) => {
    setActionError(null);
    setShareLoading(true);
    try {
      const res = await createDeviceShareLink(dev.id, {
        label: newShareLabel.trim() || undefined,
        expiresInHours: newShareHours,
        includeTrail: newShareTrail,
      });
      const url = `${window.location.origin}/?share=${encodeURIComponent(res.token)}`;
      setJustCreatedShareUrl(url);
      setNewShareLabel('');
      setShareLinks((prev) => [res.shareLink, ...prev]);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to create share link.');
    } finally {
      setShareLoading(false);
    }
  };

  const handleRevokeShareLink = async (linkId: number) => {
    setActionError(null);
    try {
      await revokeDeviceShareLink(linkId);
      setShareLinks((prev) =>
        prev.map((l) =>
          l.id === linkId ? { ...l, active: false, revokedAt: new Date().toISOString() } : l,
        ),
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to revoke share link.');
    }
  };

  const handleGeneratePairQr = async (dev: RegisteredDeviceRecord) => {
    setActionError(null);
    setPairingLoading(true);
    try {
      const res = await createDevicePairCode(dev.id);
      setPairingSession(res);
      setShowShareLinks(false);
      setRotatedToken(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to generate pairing QR code.');
    } finally {
      setPairingLoading(false);
    }
  };

  const handleToggleSharing = async (dev: RegisteredDeviceRecord) => {
    setActionError(null);
    try {
      const updated = await setDeviceSharing(dev.id, !dev.consentGranted);
      setSelected(updated);
      const perms = await fetchDevicePermissions(dev.id);
      setPermissions(perms);
      onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to update sharing permission.');
    }
  };

  const handleRevoke = async (dev: RegisteredDeviceRecord) => {
    setActionError(null);
    try {
      const updated = await revokeDevice(dev.id);
      setSelected(updated);
      onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to revoke device.');
    }
  };

  const handleRotate = async (dev: RegisteredDeviceRecord) => {
    setActionError(null);
    try {
      const res = await rotateDeviceCredential(dev.id);
      setSelected(res.device);
      setRotatedToken(res.deviceToken);
      onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to rotate credential.');
    }
  };

  const handleDelete = async (dev: RegisteredDeviceRecord) => {
    setActionError(null);
    try {
      await deleteDeviceRecord(dev.id);
      setSelected(null);
      onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to delete device.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-white">Device Intelligence</h2>
          <p className="text-xs text-slate-400">
            Authorized, consent-enrolled devices only. No fabricated or covert positions are shown.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/10 whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
          <button
            onClick={onOpenRegister}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-medium text-white hover:bg-blue-500 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" /> Register Device
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name, ID, group, or tag..."
          className="min-w-[200px] flex-1 rounded-lg border border-white/10 bg-slate-950/70 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
        />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-white/10 bg-slate-950/70 px-3 py-2 text-xs text-slate-200 focus:border-blue-500/60 focus:outline-none"
        >
          <option value="all">All statuses</option>
          <option value="live">Live (&le;5m)</option>
          <option value="delayed">Delayed (&le;30m)</option>
          <option value="offline">Offline</option>
          <option value="no_signal">No signal</option>
          <option value="revoked">Revoked</option>
        </select>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-lg border border-white/10 bg-slate-950/70 px-3 py-2 text-xs text-slate-200 focus:border-blue-500/60 focus:outline-none"
        >
          <option value="all">All categories</option>
          <option value="android">Android</option>
          <option value="ios">iOS</option>
          <option value="web">Web</option>
          <option value="enterprise">Enterprise</option>
        </select>
        {availableGroups.length > 0 && (
          <select
            value={groupFilter}
            onChange={(e) => setGroupFilter(e.target.value)}
            className="rounded-lg border border-white/10 bg-slate-950/70 px-3 py-2 text-xs text-slate-200 focus:border-blue-500/60 focus:outline-none"
          >
            <option value="all">All groups</option>
            {availableGroups.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        )}
      </div>

      {actionError && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {actionError}
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-white/10 bg-slate-900/40 px-6 py-10 text-center">
          <Smartphone className="mx-auto mb-3 h-7 w-7 text-slate-500" />
          <p className="text-sm font-medium text-slate-200">No authorized devices found</p>
          <p className="mt-1 text-xs text-slate-400">
            Enroll an Android, iOS, Web, or Enterprise device with explicit location consent to begin monitoring.
          </p>
          <button
            onClick={onOpenRegister}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500"
          >
            <Plus className="h-3.5 w-3.5" /> Enroll First Device
          </button>
        </div>
      ) : (
        <>
          {/* Mobile Device Cards (clean at 360px, no horizontal scroll) */}
          <div className="space-y-2.5 md:hidden">
            {filtered.map((dev) => {
              const sig = signalLabel(dev.signalState);
              return (
                <div
                  key={dev.id}
                  className="rounded-xl border border-white/10 bg-slate-900/50 p-3.5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <button
                        onClick={() => void inspectDevice(dev)}
                        className="truncate text-left text-sm font-medium text-white hover:text-blue-400"
                      >
                        {dev.name}
                      </button>
                      <div className="truncate font-mono text-[11px] text-slate-500">
                        {dev.deviceUid} · {dev.platform}
                      </div>
                      {(dev.groupName || dev.tags.length > 0) && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {dev.groupName && (
                            <span className="rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-medium text-blue-300">
                              {dev.groupName}
                            </span>
                          )}
                          {dev.tags.slice(0, 3).map((tag) => (
                            <span
                              key={tag}
                              className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-slate-400"
                            >
                              #{tag}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <span className={`shrink-0 font-medium ${sig.cls}`}>{sig.text}</span>
                  </div>
                  <div className="mt-2.5 grid grid-cols-2 gap-2 border-t border-white/[0.06] pt-2.5 text-[11px]">
                    <div>
                      <span className="text-slate-500">Permission: </span>
                      {dev.status === 'revoked' ? (
                        <span className="text-rose-400">Revoked</span>
                      ) : dev.consentGranted ? (
                        <span className="text-emerald-400">Sharing</span>
                      ) : (
                        <span className="text-amber-400">Paused</span>
                      )}
                    </div>
                    <div className="text-right font-mono text-slate-400 tabular-nums">
                      {formatRelative(dev.lastReportedAt)}
                    </div>
                    <div className="truncate font-mono text-slate-300 tabular-nums">
                      {dev.lastLat !== null && dev.lastLng !== null
                        ? `${dev.lastLat.toFixed(3)}, ${dev.lastLng.toFixed(3)}`
                        : 'No coordinates'}
                    </div>
                    <div className="text-right font-mono text-slate-300 tabular-nums">
                      {dev.batteryPct !== null ? `${dev.batteryPct}%` : '—'}
                    </div>
                  </div>
                  <div className="mt-3 flex items-center gap-2">
                    {dev.lastLat !== null && dev.lastLng !== null && (
                      <button
                        onClick={() => onJumpToLocation(dev.lastLat!, dev.lastLng!, dev.name)}
                        className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-blue-400/30 bg-blue-600/15 py-2 text-[11px] font-medium text-blue-200 hover:bg-blue-600/25"
                      >
                        <MapPin className="h-3.5 w-3.5" /> Locate
                      </button>
                    )}
                    <button
                      onClick={() => void inspectDevice(dev)}
                      className="flex-1 rounded-lg border border-white/10 bg-white/5 py-2 text-[11px] font-medium text-slate-200 hover:bg-white/10"
                    >
                      Details
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="hidden overflow-x-auto rounded-xl border border-white/10 md:block">
            <table className="w-full text-left text-xs">
            <thead className="border-b border-white/10 bg-white/[0.03] text-slate-400">
              <tr>
                <th className="px-4 py-2.5 font-medium">Device</th>
                <th className="px-3 py-2.5 font-medium">Category</th>
                <th className="px-3 py-2.5 font-medium">Status</th>
                <th className="px-3 py-2.5 font-medium">Permission</th>
                <th className="px-3 py-2.5 font-medium">Last Coordinates</th>
                <th className="px-3 py-2.5 font-medium">Battery</th>
                <th className="px-3 py-2.5 font-medium text-right">Last Seen</th>
                <th className="px-4 py-2.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {filtered.map((dev) => {
                const sig = signalLabel(dev.signalState);
                return (
                  <tr key={dev.id} className="hover:bg-white/[0.03]">
                    <td className="px-4 py-3">
                      <button
                        onClick={() => void inspectDevice(dev)}
                        className="text-left font-medium text-white hover:text-blue-400"
                      >
                        {dev.name}
                      </button>
                      <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                        {dev.deviceUid} · {dev.platform}
                      </div>
                      {(dev.groupName || dev.tags.length > 0) && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {dev.groupName && (
                            <span className="rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-medium text-blue-300">
                              {dev.groupName}
                            </span>
                          )}
                          {dev.tags.slice(0, 3).map((tag) => (
                            <span
                              key={tag}
                              className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-slate-400"
                            >
                              #{tag}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 capitalize text-slate-300">{dev.category}</td>
                    <td className={`px-3 py-3 font-medium ${sig.cls}`}>{sig.text}</td>
                    <td className="px-3 py-3 text-xs">
                      {dev.status === 'revoked' ? (
                        <span className="text-rose-400">Revoked</span>
                      ) : dev.consentGranted ? (
                        <span className="text-emerald-400">Sharing</span>
                      ) : (
                        <span className="text-amber-400">Paused</span>
                      )}
                    </td>
                    <td className="px-3 py-3 font-mono text-[11px] text-slate-300 tabular-nums">
                      {dev.lastLat !== null && dev.lastLng !== null ? (
                        <span>
                          {dev.lastLat.toFixed(4)}, {dev.lastLng.toFixed(4)}
                          {dev.lastAccuracyM !== null ? (
                            <span className="text-slate-500"> ±{Math.round(dev.lastAccuracyM)}m</span>
                          ) : null}
                        </span>
                      ) : (
                        'Unavailable'
                      )}
                    </td>
                    <td className="px-3 py-3 font-mono text-[11px] text-slate-300 tabular-nums">
                      {dev.batteryPct !== null ? `${dev.batteryPct}%${dev.isCharging ? ' (charging)' : ''}` : '—'}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-[11px] text-slate-400 tabular-nums">
                      {formatRelative(dev.lastReportedAt)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {dev.lastLat !== null && dev.lastLng !== null && (
                          <button
                            onClick={() => onJumpToLocation(dev.lastLat!, dev.lastLng!, dev.name)}
                            className="rounded-md border border-white/10 px-2 py-1 text-[11px] text-blue-300 hover:bg-blue-500/10"
                            title="Show on globe"
                          >
                            <MapPin className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          onClick={() => void inspectDevice(dev)}
                          className="rounded-md border border-white/10 px-2 py-1 text-[11px] text-slate-300 hover:bg-white/10"
                        >
                          Details
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            </table>
          </div>
        </>
      )}

      {selected && (
        <div className="space-y-4 rounded-xl border border-white/10 bg-slate-900/50 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-white">
                {selected.name} <span className="font-mono text-xs text-slate-400">· {selected.deviceUid}</span>
              </h3>
              <p className="mt-0.5 text-xs text-slate-400">
                Consent recorded {new Date(selected.consentRecordedAt).toLocaleString()} · Permission:{' '}
                {selected.permissionStatus}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                <input
                  value={editGroup}
                  onChange={(e) => setEditGroup(e.target.value)}
                  placeholder="Group (e.g. Field Team)"
                  maxLength={40}
                  className="w-36 rounded-md border border-white/10 bg-slate-950/80 px-2 py-1 text-[11px] text-white placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
                />
                <input
                  value={editTags}
                  onChange={(e) => setEditTags(e.target.value)}
                  placeholder="Tags (comma-separated)"
                  maxLength={180}
                  className="w-44 rounded-md border border-white/10 bg-slate-950/80 px-2 py-1 text-[11px] text-white placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleSaveMeta(selected)}
                  disabled={metaSaving}
                  className="rounded-md border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/10 disabled:opacity-50"
                >
                  {metaSaving ? 'Saving...' : 'Save Group'}
                </button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {selected.status === 'active' && (
                <>
                  <button
                    onClick={() => void handleToggleSharing(selected)}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs ${
                      selected.consentGranted
                        ? 'border-amber-500/30 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
                        : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20'
                    }`}
                  >
                    {selected.consentGranted ? (
                      <>
                        <Pause className="h-3.5 w-3.5" /> Pause Sharing
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5" /> Resume Sharing
                      </>
                    )}
                  </button>
                  <button
                    onClick={() => void handleGeneratePairQr(selected)}
                    disabled={pairingLoading}
                    className="inline-flex items-center gap-1 rounded-lg border border-blue-400/30 bg-blue-600/15 px-2.5 py-1.5 text-xs font-medium text-blue-200 hover:bg-blue-600/25 disabled:opacity-50"
                  >
                    <QrCode className="h-3.5 w-3.5" /> {pairingLoading ? 'Generating...' : 'Pair Phone (QR)'}
                  </button>
                  <button
                    onClick={() => void handleToggleShareLinks(selected)}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                      showShareLinks
                        ? 'border-sky-400/40 bg-sky-600/25 text-sky-100'
                        : 'border-white/10 bg-white/5 text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    <Link2 className="h-3.5 w-3.5" /> Share Link
                  </button>
                  <button
                    onClick={() => void handleRotate(selected)}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-white/10"
                  >
                    <KeyRound className="h-3.5 w-3.5" /> Rotate Token
                  </button>
                  <button
                    onClick={() => void handleRevoke(selected)}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-200 hover:bg-rose-500/20"
                  >
                    <ShieldAlert className="h-3.5 w-3.5" /> Revoke
                  </button>
                </>
              )}
              <button
                onClick={() => void handleDelete(selected)}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-200 hover:bg-rose-500/20"
              >
                <Trash2 className="h-3.5 w-3.5" /> Delete
              </button>
            </div>
          </div>

          {pairingSession && pairingSession.deviceId === selected.id && (
            <DeviceQrPairingCard
              session={pairingSession}
              onRegenerate={() => void handleGeneratePairQr(selected)}
              onClose={() => setPairingSession(null)}
            />
          )}

          {showShareLinks && (
            <div className="space-y-3 rounded-xl border border-sky-400/30 bg-slate-950/80 p-4 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold text-white">Expiring Read-Only Live Share Links</div>
                  <p className="text-[11px] text-slate-400">
                    Share this device&apos;s live location temporarily without granting account access. Pausing sharing hides coordinates immediately.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowShareLinks(false)}
                  aria-label="Close share links"
                  className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={newShareLabel}
                  onChange={(e) => setNewShareLabel(e.target.value)}
                  placeholder="Optional label (e.g. Family, Dispatch)"
                  maxLength={80}
                  className="min-w-[180px] flex-1 rounded-lg border border-white/10 bg-slate-900/90 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
                />
                <select
                  value={newShareHours}
                  onChange={(e) => setNewShareHours(Number(e.target.value))}
                  className="rounded-lg border border-white/10 bg-slate-900/90 px-2.5 py-1.5 text-xs text-slate-200 focus:border-blue-500/60 focus:outline-none"
                >
                  <option value={1}>Expires in 1h</option>
                  <option value={6}>Expires in 6h</option>
                  <option value={24}>Expires in 24h</option>
                  <option value={168}>Expires in 7d</option>
                </select>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300">
                  <input
                    type="checkbox"
                    checked={newShareTrail}
                    onChange={(e) => setNewShareTrail(e.target.checked)}
                    className="accent-blue-500"
                  />
                  Include trail
                </label>
                <button
                  type="button"
                  onClick={() => void handleCreateShareLink(selected)}
                  disabled={shareLoading}
                  className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50"
                >
                  {shareLoading ? 'Creating...' : 'Create Link'}
                </button>
              </div>

              {justCreatedShareUrl && (
                <div className="space-y-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5">
                  <div className="text-[11px] font-medium text-emerald-200">
                    New share link created (copy now — only its hash is stored):
                  </div>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 break-all font-mono text-[10px] text-white">
                      {justCreatedShareUrl}
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(justCreatedShareUrl).catch(() => {});
                        setCopiedShareUrl(true);
                        setTimeout(() => setCopiedShareUrl(false), 1800);
                      }}
                      className="shrink-0 rounded-md border border-white/15 bg-white/10 px-2 py-1 text-[11px] text-white hover:bg-white/20"
                    >
                      {copiedShareUrl ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </div>
              )}

              {shareLinks.length > 0 && (
                <div className="max-h-40 space-y-1.5 overflow-y-auto border-t border-white/[0.08] pt-2">
                  {shareLinks.map((lnk) => (
                    <div
                      key={lnk.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="min-w-0">
                        <span className="font-medium text-slate-200">
                          {lnk.label || `Link #${lnk.id}`}
                        </span>
                        <span className="ml-2 text-slate-500">
                          {lnk.active
                            ? `Expires ${new Date(lnk.expiresAt).toLocaleString()}`
                            : lnk.revokedAt
                              ? 'Revoked'
                              : 'Expired'}
                          {lnk.includeTrail ? ' · Trail' : ' · Pin only'}
                        </span>
                      </div>
                      {lnk.active ? (
                        <button
                          type="button"
                          onClick={() => void handleRevokeShareLink(lnk.id)}
                          className="shrink-0 rounded border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[10px] font-medium text-rose-200 hover:bg-rose-500/20"
                        >
                          Revoke
                        </button>
                      ) : (
                        <span className="shrink-0 text-[10px] text-slate-500">Inactive</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {rotatedToken && (
            <div className="rounded-lg border border-blue-500/30 bg-blue-500/10 p-3 text-xs text-blue-100">
              <div className="font-medium">New device credential (shown once):</div>
              <div className="mt-1 break-all font-mono text-[11px] text-white">{rotatedToken}</div>
            </div>
          )}

          {detailLoading ? (
            <p className="text-xs text-slate-400">Loading device history and permission records...</p>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-300">
                    Location Timeline ({history.length})
                  </span>
                  <div className="flex items-center gap-1.5">
                    <select
                      value={historyRangeHours}
                      onChange={(e) => {
                        const h = Number(e.target.value);
                        setHistoryRangeHours(h);
                        void loadDeviceDetail(selected, h);
                      }}
                      className="rounded-md border border-white/10 bg-slate-950/80 px-2 py-1 text-[11px] text-slate-200 focus:border-blue-500/60 focus:outline-none"
                    >
                      <option value={1}>Last 1h</option>
                      <option value={24}>Last 24h</option>
                      <option value={168}>Last 7d</option>
                      <option value={720}>Last 30d</option>
                      <option value={0}>All retained</option>
                    </select>
                    {history.length > 0 && onPlotHistoryTrail && (
                      <button
                        type="button"
                        onClick={() =>
                          onPlotHistoryTrail(
                            selected.name,
                            history.map((pt) => ({
                              lat: pt.lat,
                              lng: pt.lng,
                              recordedAt: pt.recordedAt,
                              speedMps: pt.speedMps,
                              batteryPct: pt.batteryPct,
                              accuracyM: pt.accuracyM,
                            })),
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-blue-400/30 bg-blue-600/20 px-2 py-1 text-[11px] font-medium text-blue-200 hover:bg-blue-600/30"
                      >
                        <Route className="h-3 w-3" /> Playback
                      </button>
                    )}
                  </div>
                </div>
                {history.length >= 2 && (
                  <div className="mb-2.5 space-y-2 rounded-lg border border-white/10 bg-slate-950/60 p-2.5">
                    <div className="grid grid-cols-4 gap-2 text-center">
                      <div>
                        <div className="text-[10px] text-slate-500">Distance</div>
                        <div className="font-mono text-xs font-semibold text-white tabular-nums">
                          {formatDistanceKm(tripSummary.totalDistanceKm)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">Duration</div>
                        <div className="font-mono text-xs font-semibold text-white tabular-nums">
                          {formatDurationShort(tripSummary.durationSec)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">Avg / Max</div>
                        <div className="font-mono text-xs font-semibold text-sky-300 tabular-nums">
                          {Math.round(tripSummary.avgSpeedKmh)} / {Math.round(tripSummary.maxSpeedKmh)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">Stops</div>
                        <div className="font-mono text-xs font-semibold text-amber-300 tabular-nums">
                          {tripSummary.stops.length}
                        </div>
                      </div>
                    </div>
                    {tripSummary.stops.length > 0 && (
                      <div className="flex flex-wrap gap-1 border-t border-white/[0.06] pt-2">
                        {tripSummary.stops.slice(0, 4).map((stop, idx) => (
                          <button
                            key={`${stop.startedAt}-${idx}`}
                            type="button"
                            onClick={() =>
                              onJumpToLocation(
                                stop.lat,
                                stop.lng,
                                `${selected.name} Stop #${idx + 1} (${formatDurationShort(stop.durationSec)})`,
                              )
                            }
                            className="inline-flex items-center gap-1 rounded border border-amber-400/25 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-200 hover:bg-amber-500/20"
                          >
                            <MapPin className="h-2.5 w-2.5" />
                            Stop {idx + 1} · {formatDurationShort(stop.durationSec)}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {history.length > 0 && (
                  <div className="mb-2 flex flex-wrap items-center gap-1.5">
                    {(['geojson', 'kml', 'gpx'] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() =>
                          void downloadDeviceTrack(
                            selected.id,
                            selected.deviceUid,
                            fmt,
                            historyRangeHours > 0 ? historyRangeHours : undefined,
                          ).catch((err) =>
                            setActionError(err instanceof Error ? err.message : 'Export failed.'),
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-medium uppercase text-slate-300 hover:bg-white/10 hover:text-white"
                      >
                        <Download className="h-2.5 w-2.5" /> {fmt}
                      </button>
                    ))}
                  </div>
                )}
                {history.length === 0 ? (
                  <p className="text-xs text-slate-500">No location reports in this time range.</p>
                ) : (
                  <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1 text-xs">
                    {history.slice(0, 30).map((h) => (
                      <div
                        key={h.id}
                        className="flex items-center justify-between gap-2 border-b border-white/[0.06] pb-1 font-mono text-[11px] text-slate-300 tabular-nums"
                      >
                        <span>
                          {h.lat.toFixed(4)}, {h.lng.toFixed(4)}
                          {h.accuracyM !== null ? ` ±${Math.round(h.accuracyM)}m` : ''}
                        </span>
                        <span className="shrink-0 text-slate-500" title={new Date(h.recordedAt).toISOString()}>
                          {formatRelative(h.recordedAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div>
                <div className="mb-2 text-xs font-medium text-slate-300">Consent & Permission Log</div>
                <div className="max-h-44 space-y-2 overflow-y-auto pr-1 text-xs">
                  {permissions.map((p) => (
                    <div key={p.id} className="border-b border-white/[0.06] pb-1.5">
                      <div className="flex items-center justify-between">
                        <span className={p.granted ? 'text-emerald-400' : 'text-rose-400'}>
                          {p.granted ? 'Permission granted' : 'Authorization revoked'}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                          {new Date(p.recordedAt).toLocaleString()}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-400">{p.consentText}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const DeviceQrPairingCard: React.FC<{
  session: {
    code: string;
    expiresAt: string;
    deviceName: string;
    deviceUid: string;
  };
  onRegenerate: () => void;
  onClose: () => void;
}> = ({ session, onRegenerate, onClose }) => {
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [remainingSec, setRemainingSec] = useState(() =>
    Math.max(0, Math.round((new Date(session.expiresAt).getTime() - Date.now()) / 1000)),
  );

  useEffect(() => {
    const update = () => {
      setRemainingSec(
        Math.max(0, Math.round((new Date(session.expiresAt).getTime() - Date.now()) / 1000)),
      );
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [session.expiresAt]);

  const pairUrl = `${window.location.origin}/?pair=${encodeURIComponent(session.code)}`;
  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  const expired = remainingSec === 0;

  return (
    <div className="flex flex-col gap-4 rounded-xl border border-blue-400/35 bg-slate-950/85 p-4 sm:flex-row sm:items-center">
      <div className="mx-auto shrink-0 rounded-xl bg-white p-2.5 shadow-lg sm:mx-0">
        <QRCodeSVG value={pairUrl} size={136} level="M" />
      </div>
      <div className="min-w-0 flex-1 space-y-2 text-xs">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="font-semibold text-white">Scan to Pair {session.deviceName}</div>
            <div className="text-[11px] text-slate-400">
              {session.deviceUid} · Single-use code ·{' '}
              <span className={expired ? 'font-medium text-rose-400' : 'font-mono text-sky-300 tabular-nums'}>
                {expired ? 'Expired' : `Expires in ${mins}:${String(secs).padStart(2, '0')}`}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close QR pairing"
            className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
        <p className="text-[11px] text-slate-400">
          Open this QR on your phone camera. When you confirm pairing, OMNIVEX issues a fresh private credential to that phone—no long-lived token is ever placed inside the QR code.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard.writeText(pairUrl).catch(() => {});
              setCopiedUrl(true);
              setTimeout(() => setCopiedUrl(false), 1800);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] text-slate-200 hover:bg-white/10"
          >
            {copiedUrl ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
            {copiedUrl ? 'Link Copied' : 'Copy Pairing Link'}
          </button>
          <button
            type="button"
            onClick={onRegenerate}
            className="inline-flex items-center gap-1 rounded-lg border border-blue-400/30 bg-blue-600/15 px-2.5 py-1.5 text-[11px] text-blue-200 hover:bg-blue-600/25"
          >
            <RefreshCw className="h-3 w-3" /> Regenerate
          </button>
        </div>
      </div>
    </div>
  );
};

export const DeviceRegistrationModule: React.FC<{
  onRegistered: () => void;
}> = ({ onRegistered }) => {
  const [name, setName] = useState('');
  const [category, setCategory] = useState<DeviceCategory>('android');
  const [platform, setPlatform] = useState('Android 15');
  const [groupName, setGroupName] = useState('');
  const [tagsInput, setTagsInput] = useState('');
  const [permissionStatus, setPermissionStatus] = useState<DevicePermissionStatus>('granted');
  const [consentConfirmed, setConsentConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ device: RegisteredDeviceRecord; deviceToken: string } | null>(null);
  const [regPairing, setRegPairing] = useState<{
    code: string;
    expiresAt: string;
    deviceName: string;
    deviceUid: string;
  } | null>(null);
  const [regPairingLoading, setRegPairingLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [selfReportStatus, setSelfReportStatus] = useState<string | null>(null);
  const [liveSharing, setLiveSharing] = useState(false);
  const [liveUpdatesSent, setLiveUpdatesSent] = useState(0);
  const [showCompanionSpecs, setShowCompanionSpecs] = useState(false);
  const [specTab, setSpecTab] = useState<'android' | 'ios' | 'rest'>('android');
  const watchIdRef = useRef<number | null>(null);
  const lastSentAtRef = useRef<number>(0);

  const stopLiveSharing = () => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setLiveSharing(false);
  };

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  const toggleLiveSharing = () => {
    if (!created) return;
    if (liveSharing) {
      stopLiveSharing();
      setSelfReportStatus(`Live sharing stopped (${liveUpdatesSent} updates sent).`);
      return;
    }
    if (!navigator.geolocation) {
      setSelfReportStatus('Browser geolocation is unavailable.');
      return;
    }
    setLiveUpdatesSent(0);
    setLiveSharing(true);
    setSelfReportStatus('Live sharing active — waiting for GPS permission...');
    watchIdRef.current = navigator.geolocation.watchPosition(
      async (pos) => {
        const now = Date.now();
        if (now - lastSentAtRef.current < 8_000) return;
        lastSentAtRef.current = now;
        try {
          const result = await reportWithDeviceToken(created.deviceToken, {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracyM: pos.coords.accuracy,
            altitudeM: pos.coords.altitude,
            speedMps: pos.coords.speed,
            headingDeg: pos.coords.heading,
            permissionStatus: 'granted',
            source: 'web_live_watch',
          });
          setLiveUpdatesSent((n) => n + 1);
          setSelfReportStatus(
            `Live fix reported (${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)}, ±${Math.round(pos.coords.accuracy)}m). Geofence triggers: ${result.geofenceTriggered}.`,
          );
          onRegistered();
        } catch (err) {
          setSelfReportStatus(err instanceof Error ? err.message : 'Live report stopped or rejected.');
          stopLiveSharing();
        }
      },
      (geoErr) => {
        setSelfReportStatus(`GPS unavailable or denied: ${geoErr.message}`);
        stopLiveSharing();
      },
      { enableHighAccuracy: true, maximumAge: 5_000, timeout: 15_000 },
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!consentConfirmed) {
      setError('You must confirm explicit device owner consent before registering a device.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await registerDevice({
        name,
        category,
        platform,
        groupName: groupName.trim() || undefined,
        tags: tagsInput.trim() || undefined,
        consentConfirmed: true,
        permissionStatus,
      });
      setCreated(res);
      setName('');
      setGroupName('');
      setTagsInput('');
      setConsentConfirmed(false);
      onRegistered();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register device.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopy = async (text: string) => {
    await navigator.clipboard.writeText(text).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleReportCurrentBrowser = () => {
    if (!created) return;
    if (!navigator.geolocation) {
      setSelfReportStatus('Browser geolocation is unavailable.');
      return;
    }
    setSelfReportStatus('Requesting location permission from browser...');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const result = await reportWithDeviceToken(created.deviceToken, {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracyM: pos.coords.accuracy,
            altitudeM: pos.coords.altitude,
            speedMps: pos.coords.speed,
            headingDeg: pos.coords.heading,
            permissionStatus: 'granted',
            source: 'web_consent',
          });
          setSelfReportStatus(
            `Location reported (${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)}). Geofence triggers: ${result.geofenceTriggered}.`,
          );
          onRegistered();
        } catch (err) {
          setSelfReportStatus(err instanceof Error ? err.message : 'Report failed.');
        }
      },
      (geoErr) => {
        setSelfReportStatus(`Permission denied or unavailable: ${geoErr.message}`);
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };

  return (
    <div className="max-w-2xl space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-white">Device Registration</h2>
        <p className="mt-0.5 text-xs text-slate-400">
          Enroll only devices you own or are explicitly authorized to monitor. Each device receives a revocable API credential stored as a SHA-256 hash.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4 rounded-xl border border-white/10 bg-slate-900/40 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1.5 text-xs text-slate-300">
            <span>Device label</span>
            <input
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Field Unit Alpha"
              className="w-full rounded-lg border border-white/10 bg-slate-950/80 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
            />
          </label>
          <label className="space-y-1.5 text-xs text-slate-300">
            <span>Category</span>
            <select
              value={category}
              onChange={(e) => {
                const c = e.target.value as DeviceCategory;
                setCategory(c);
                setPlatform(
                  c === 'android'
                    ? 'Android 15'
                    : c === 'ios'
                      ? 'iOS 18'
                      : c === 'web'
                        ? 'Web Browser'
                        : 'Enterprise Telemetry',
                );
              }}
              className="w-full rounded-lg border border-white/10 bg-slate-950/80 px-3 py-2 text-xs text-white focus:border-blue-500/60 focus:outline-none"
            >
              <option value="android">Android Application</option>
              <option value="ios">iOS Application</option>
              <option value="web">Web Location Sharing</option>
              <option value="enterprise">Enterprise Device</option>
            </select>
          </label>
          <label className="space-y-1.5 text-xs text-slate-300">
            <span>Platform / OS version</span>
            <input
              value={platform}
              onChange={(e) => setPlatform(e.target.value)}
              className="w-full rounded-lg border border-white/10 bg-slate-950/80 px-3 py-2 text-xs text-white focus:border-blue-500/60 focus:outline-none"
            />
          </label>
          <label className="space-y-1.5 text-xs text-slate-300">
            <span>Initial permission status</span>
            <select
              value={permissionStatus}
              onChange={(e) => setPermissionStatus(e.target.value as DevicePermissionStatus)}
              className="w-full rounded-lg border border-white/10 bg-slate-950/80 px-3 py-2 text-xs text-white focus:border-blue-500/60 focus:outline-none"
            >
              <option value="granted">Granted (Precise)</option>
              <option value="approximate">Approximate</option>
              <option value="prompt">Awaiting prompt</option>
            </select>
          </label>
          <label className="space-y-1.5 text-xs text-slate-300">
            <span>Group (optional)</span>
            <input
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder="Field Team, Family, Fleet..."
              maxLength={40}
              className="w-full rounded-lg border border-white/10 bg-slate-950/80 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
            />
          </label>
          <label className="space-y-1.5 text-xs text-slate-300">
            <span>Tags (optional, comma-separated)</span>
            <input
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder="van, north, primary"
              maxLength={180}
              className="w-full rounded-lg border border-white/10 bg-slate-950/80 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
            />
          </label>
        </div>

        <label className="flex items-start gap-2.5 rounded-lg border border-blue-500/20 bg-blue-500/[0.06] p-3 text-xs text-slate-200">
          <input
            type="checkbox"
            checked={consentConfirmed}
            onChange={(e) => setConsentConfirmed(e.target.checked)}
            className="mt-0.5 accent-blue-500"
          />
          <span>
            I confirm that I own or have explicit authorization from this device&apos;s user to enroll it and share voluntary location updates with OMNIVEX. Authorization can be revoked at any time.
          </span>
        </label>

        {error && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
        >
          <ShieldCheck className="h-4 w-4" />
          {submitting ? 'Enrolling...' : 'Enroll Authorized Device'}
        </button>
      </form>

      {created && (
        <div className="space-y-3 rounded-xl border border-emerald-500/30 bg-emerald-500/[0.06] p-5">
          <div className="text-sm font-semibold text-emerald-200">
            Device enrolled: {created.device.name} ({created.device.deviceUid})
          </div>
          <p className="text-xs text-slate-300">
            Save this device reporting token now. For security, only its SHA-256 hash is stored and it cannot be viewed again.
          </p>
          <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-slate-950/80 px-3 py-2">
            <code className="flex-1 break-all font-mono text-[11px] text-white">{created.deviceToken}</code>
            <button
              onClick={() => void handleCopy(created.deviceToken)}
              className="rounded-md border border-white/10 px-2 py-1 text-xs text-slate-200 hover:bg-white/10"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                setError(null);
                setRegPairingLoading(true);
                try {
                  const res = await createDevicePairCode(created.device.id);
                  setRegPairing(res);
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Failed to create pairing QR.');
                } finally {
                  setRegPairingLoading(false);
                }
              }}
              disabled={regPairingLoading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-400/30 bg-blue-600/20 px-3 py-2 text-xs font-medium text-blue-100 hover:bg-blue-600/30 disabled:opacity-50"
            >
              <QrCode className="h-3.5 w-3.5" /> {regPairingLoading ? 'Generating...' : 'Pair Phone (QR)'}
            </button>
            <button
              type="button"
              onClick={handleReportCurrentBrowser}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/10"
            >
              <Crosshair className="h-3.5 w-3.5" /> Report Current GPS Once
            </button>
            <button
              type="button"
              onClick={toggleLiveSharing}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium ${
                liveSharing
                  ? 'border-rose-400/40 bg-rose-600/25 text-rose-100 hover:bg-rose-600/35'
                  : 'border-emerald-400/40 bg-emerald-600/20 text-emerald-100 hover:bg-emerald-600/30'
              }`}
            >
              {liveSharing ? (
                <>
                  <Square className="h-3.5 w-3.5 fill-current" /> Stop Live Sharing ({liveUpdatesSent})
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" /> Start Live Sharing
                </>
              )}
            </button>
          </div>
          {regPairing && (
            <DeviceQrPairingCard
              session={regPairing}
              onRegenerate={async () => {
                setRegPairingLoading(true);
                try {
                  const res = await createDevicePairCode(created.device.id);
                  setRegPairing(res);
                } finally {
                  setRegPairingLoading(false);
                }
              }}
              onClose={() => setRegPairing(null)}
            />
          )}
          {selfReportStatus && <p className="text-xs text-slate-200">{selfReportStatus}</p>}

          <div className="rounded-lg border border-white/10 bg-slate-950/80 p-3">
            <button
              type="button"
              onClick={() => setShowCompanionSpecs((v) => !v)}
              className="flex w-full items-center justify-between text-left text-xs font-medium text-slate-200"
            >
              <span className="inline-flex items-center gap-1.5">
                <Code2 className="h-3.5 w-3.5 text-blue-400" />
                Companion App Integration (Android / iOS / REST)
              </span>
              <span className="text-[11px] text-blue-400">{showCompanionSpecs ? 'Hide' : 'Show'}</span>
            </button>

            {showCompanionSpecs && (
              <div className="mt-3 space-y-2.5">
                <p className="text-[11px] text-slate-400">
                  A web dashboard cannot silently read another device&apos;s GPS. Use your own native Android or iOS companion app with explicit OS location permission to POST updates to the secure endpoint below.
                </p>
                <div className="flex gap-1.5">
                  {(['android', 'ios', 'rest'] as const).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setSpecTab(tab)}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-medium uppercase ${
                        specTab === tab
                          ? 'bg-blue-600 text-white'
                          : 'bg-white/5 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      {tab}
                    </button>
                  ))}
                </div>
                <pre className="overflow-x-auto whitespace-pre-wrap rounded-lg bg-slate-900 p-2.5 font-mono text-[11px] text-slate-300">
                  {specTab === 'rest'
                    ? `POST ${window.location.origin}/api/devices/report
X-Device-Token: ${created.deviceToken}
Content-Type: application/json

{"lat": 37.7749, "lng": -122.4194, "accuracyM": 12, "batteryPct": 86, "permissionStatus": "granted"}`
                    : specTab === 'android'
                      ? `// Kotlin (FusedLocationProviderClient — requires ACCESS_FINE_LOCATION)
val req = LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 15_000L).build()
fusedClient.requestLocationUpdates(req, object : LocationCallback() {
  override fun onLocationResult(res: LocationResult) {
    val loc = res.lastLocation ?: return
    val body = """{"lat":\${loc.latitude},"lng":\${loc.longitude},"accuracyM":\${loc.accuracy},"permissionStatus":"granted","source":"android_native"}"""
    // POST body to ${window.location.origin}/api/devices/report
    // Header: X-Device-Token: <stored in EncryptedSharedPreferences>
  }
}, Looper.getMainLooper())`
                      : `// Swift (CLLocationManager — requires WhenInUse / Always authorization)
func locationManager(_ manager: CLLocationManager, didUpdateLocations locs: [CLLocation]) {
  guard let loc = locs.last else { return }
  var req = URLRequest(url: URL(string: "${window.location.origin}/api/devices/report")!)
  req.httpMethod = "POST"
  req.setValue("application/json", forHTTPHeaderField: "Content-Type")
  req.setValue(deviceTokenFromKeychain, forHTTPHeaderField: "X-Device-Token")
  let payload: [String: Any] = ["lat": loc.coordinate.latitude, "lng": loc.coordinate.longitude, "accuracyM": loc.horizontalAccuracy, "permissionStatus": "granted", "source": "ios_native"]
  req.httpBody = try? JSONSerialization.data(withJSONObject: payload)
  URLSession.shared.dataTask(with: req).resume()
}`}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
