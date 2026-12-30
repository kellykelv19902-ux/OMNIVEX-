import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Laptop,
  Loader2,
  LogOut,
  MailCheck,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import {
  adminUpdateUser,
  fetchAdminApiUsage,
  fetchAdminAuditLogs,
  fetchAdminSecurityEvents,
  fetchAdminUsers,
  fetchMySecurityEvents,
  fetchSecurityOverview,
  fetchUserSessions,
  recordClientSecurityMilestone,
  revokeAllOtherUserSessions,
  revokeSessionById,
} from '../lib/api.ts';
import {
  reloadCurrentUser,
  sendPasswordReset,
  sendVerificationEmailToUser,
} from '../lib/firebase.ts';
import type {
  AdminAuditLogRecord,
  AdminUserSummary,
  ApiUsageMetric,
  SecurityEventRecord,
  SecurityOverview,
  UserProfile,
  UserRole,
  UserSessionRecord,
} from '../types/geo.ts';

interface SecurityCenterModalProps {
  profile: UserProfile | null;
  userEmail: string | null;
  isSignedIn: boolean;
  onSignIn: () => Promise<void>;
  onSecureSignOut: () => Promise<void>;
  onRefreshProfile: () => Promise<void>;
  onClose: () => void;
}

type CenterTab = 'overview' | 'sessions' | 'activity' | 'admin';

function formatRelativeTime(iso: string | null): string {
  if (!iso) return 'Never';
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return 'Unknown';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(ts).toLocaleDateString();
}

function SeverityDot({ severity }: { severity: 'info' | 'warning' | 'critical' }) {
  if (severity === 'critical') return <span className="h-2 w-2 shrink-0 rounded-full bg-rose-400" />;
  if (severity === 'warning') return <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" />;
  return <span className="h-2 w-2 shrink-0 rounded-full bg-purple-400" />;
}

export default function SecurityCenterModal({
  profile,
  userEmail,
  isSignedIn,
  onSignIn,
  onSecureSignOut,
  onRefreshProfile,
  onClose,
}: SecurityCenterModalProps) {
  const isAdmin = profile?.role === 'admin';
  const [tab, setTab] = useState<CenterTab>('overview');
  const [loading, setLoading] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [overview, setOverview] = useState<SecurityOverview | null>(null);
  const [sessions, setSessions] = useState<UserSessionRecord[]>([]);
  const [events, setEvents] = useState<SecurityEventRecord[]>([]);

  // Admin state
  const [adminView, setAdminView] = useState<'users' | 'events' | 'audit' | 'usage'>('users');
  const [adminUsers, setAdminUsers] = useState<AdminUserSummary[]>([]);
  const [adminEvents, setAdminEvents] = useState<SecurityEventRecord[]>([]);
  const [adminLogs, setAdminLogs] = useState<AdminAuditLogRecord[]>([]);
  const [apiUsage, setApiUsage] = useState<ApiUsageMetric[]>([]);
  const [busyUserId, setBusyUserId] = useState<number | null>(null);
  const [showMfaGuide, setShowMfaGuide] = useState(false);

  const loadUserSecurity = useCallback(async () => {
    if (!isSignedIn) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [ov, sess, ev] = await Promise.all([
        fetchSecurityOverview(),
        fetchUserSessions(),
        fetchMySecurityEvents(),
      ]);
      setOverview(ov);
      setSessions(sess);
      setEvents(ev);
    } catch {
      setErrorMsg('Unable to load security details right now.');
    } finally {
      setLoading(false);
    }
  }, [isSignedIn]);

  const loadAdminData = useCallback(async () => {
    if (!isSignedIn || !isAdmin) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [u, ev, lg, usg] = await Promise.all([
        fetchAdminUsers(),
        fetchAdminSecurityEvents(),
        fetchAdminAuditLogs(),
        fetchAdminApiUsage(),
      ]);
      setAdminUsers(u);
      setAdminEvents(ev);
      setAdminLogs(lg);
      setApiUsage(usg);
    } catch {
      setErrorMsg('Administrator access could not be verified.');
    } finally {
      setLoading(false);
    }
  }, [isSignedIn, isAdmin]);

  useEffect(() => {
    if (!isSignedIn) return;
    if (tab === 'admin' && isAdmin) {
      loadAdminData();
    } else {
      loadUserSecurity();
    }
  }, [isSignedIn, tab, isAdmin, loadUserSecurity, loadAdminData]);

  const handleSendVerification = async () => {
    setActionMsg(null);
    setErrorMsg(null);
    try {
      await sendVerificationEmailToUser();
      await recordClientSecurityMilestone('email_verification_sent');
      setActionMsg('Verification link sent to your email address.');
      loadUserSecurity();
    } catch {
      setErrorMsg('Could not send verification email right now. Try again shortly.');
    }
  };

  const handleRefreshVerification = async () => {
    setActionMsg(null);
    setErrorMsg(null);
    try {
      await reloadCurrentUser();
      await onRefreshProfile();
      await loadUserSecurity();
      setActionMsg('Account verification status refreshed.');
    } catch {
      setErrorMsg('Unable to refresh account status.');
    }
  };

  const handlePasswordReset = async () => {
    if (!userEmail) return;
    setActionMsg(null);
    setErrorMsg(null);
    try {
      await sendPasswordReset(userEmail);
      await recordClientSecurityMilestone('password_reset_requested');
      setActionMsg('Password reset link sent to your email address.');
      loadUserSecurity();
    } catch {
      setErrorMsg('Could not send password reset email.');
    }
  };

  const handleRevokeSession = async (sessionId: number) => {
    setActionMsg(null);
    setErrorMsg(null);
    try {
      await revokeSessionById(sessionId);
      setActionMsg('Device session signed out.');
      loadUserSecurity();
    } catch {
      setErrorMsg('Could not revoke that session.');
    }
  };

  const handleRevokeOthers = async () => {
    setActionMsg(null);
    setErrorMsg(null);
    try {
      const count = await revokeAllOtherUserSessions();
      setActionMsg(
        count > 0
          ? `Signed out ${count} other active device session${count === 1 ? '' : 's'}.`
          : 'No other active sessions to sign out.',
      );
      loadUserSecurity();
    } catch {
      setErrorMsg('Could not sign out other sessions.');
    }
  };

  const handleAdminRoleChange = async (target: AdminUserSummary, role: UserRole) => {
    if (target.role === role) return;
    setBusyUserId(target.id);
    setActionMsg(null);
    setErrorMsg(null);
    try {
      const updated = await adminUpdateUser(target.id, { role });
      setAdminUsers((prev) => prev.map((u) => (u.id === target.id ? updated : u)));
      setActionMsg(`Updated role to ${updated.role} for ${updated.email}.`);
      loadAdminData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Role update failed.');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleAdminSuspendToggle = async (target: AdminUserSummary) => {
    const nextStatus = target.accountStatus === 'suspended' ? 'active' : 'suspended';
    setBusyUserId(target.id);
    setActionMsg(null);
    setErrorMsg(null);
    try {
      const updated = await adminUpdateUser(target.id, {
        accountStatus: nextStatus,
        ...(nextStatus === 'suspended' ? { reason: 'Suspended from Security Dashboard' } : {}),
      });
      setAdminUsers((prev) => prev.map((u) => (u.id === target.id ? updated : u)));
      setActionMsg(
        nextStatus === 'suspended'
          ? `Suspended ${updated.email} and revoked active sessions.`
          : `Restored ${updated.email} to active status.`,
      );
      loadAdminData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Status update failed.');
    } finally {
      setBusyUserId(null);
    }
  };

  const scoreColor =
    !overview
      ? 'text-slate-300'
      : overview.score >= 80
        ? 'text-emerald-300'
        : overview.score >= 60
          ? 'text-purple-300'
          : 'text-amber-300';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-2.5 backdrop-blur-md sm:p-4">
      <div
        role="dialog"
        aria-label="OMNIVEX Security Center"
        className="tn-glass-strong flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-violet-400/25 bg-[#070411]/95 shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-purple-400/30 bg-purple-600/20 text-purple-300">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate font-[family-name:var(--font-display)] text-sm font-bold tracking-wide text-white sm:text-base">
                OMNIVEX Security Center
              </h2>
              <p className="truncate text-[11px] text-slate-400">
                Account protection, sessions, alerts &amp; access control
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close security center"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-400 transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        {isSignedIn && (
          <div className="flex items-center gap-1 overflow-x-auto border-b border-white/10 px-3 py-2">
            {(
              [
                { id: 'overview', label: 'Overview', icon: Shield },
                { id: 'sessions', label: 'Sessions', icon: Laptop },
                { id: 'activity', label: 'Activity', icon: Activity },
                ...(isAdmin ? [{ id: 'admin', label: 'Admin', icon: ShieldAlert }] : []),
              ] as Array<{ id: CenterTab; label: string; icon: typeof Shield }>
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setActionMsg(null);
                  setErrorMsg(null);
                  setTab(id);
                }}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium transition whitespace-nowrap ${
                  tab === id
                    ? 'bg-purple-600/25 text-purple-200 border border-purple-400/40'
                    : 'text-slate-400 border border-transparent hover:bg-white/5 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => (tab === 'admin' ? loadAdminData() : loadUserSecurity())}
              title="Refresh security data"
              aria-label="Refresh security data"
              className="ml-auto flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        )}

        {/* Body */}
        <div className="tn-scroll flex-1 overflow-y-auto overscroll-contain p-4">
          {!isSignedIn ? (
            <div className="space-y-4 py-6 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-purple-400/30 bg-purple-600/15 text-purple-300">
                <Shield className="h-6 w-6" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-white">Sign in to open your Security Center</h3>
                <p className="mx-auto max-w-sm text-xs text-slate-400">
                  Manage active device sessions, review login alerts, verify your email, and control access permissions.
                </p>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await onSignIn();
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-purple-600 px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-purple-500"
              >
                Sign in with Google
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {actionMsg && (
                <div className="flex items-center gap-2 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{actionMsg}</span>
                </div>
              )}
              {errorMsg && (
                <div className="flex items-center gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {/* OVERVIEW TAB */}
              {tab === 'overview' && (
                <div className="space-y-4">
                  {/* Account Status Card */}
                  <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                    <div className="space-y-1">
                      <div className="text-[11px] uppercase tracking-wider text-slate-400">
                        Account Protection Score
                      </div>
                      <div className="flex items-baseline gap-2">
                        <span className={`font-mono text-3xl font-bold tabular-nums ${scoreColor}`}>
                          {overview ? overview.score : '—'}
                        </span>
                        <span className="text-xs text-slate-400">/ 100</span>
                        {overview && (
                          <span className="text-xs font-semibold text-slate-200">
                            · {overview.statusLabel}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Role: <span className="font-semibold capitalize text-purple-300">{overview?.role ?? profile?.role ?? 'user'}</span>
                        {' · '}
                        Status: <span className="font-semibold capitalize text-emerald-300">{overview?.accountStatus ?? 'active'}</span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-center">
                      <div className="rounded-xl border border-white/10 bg-slate-900/60 px-3 py-2">
                        <div className="font-mono text-base font-bold tabular-nums text-white">
                          {overview?.activeSessionCount ?? sessions.filter((s) => !s.revokedAt).length}
                        </div>
                        <div className="text-[10px] text-slate-400">Active Sessions</div>
                      </div>
                      <div className="rounded-xl border border-white/10 bg-slate-900/60 px-3 py-2">
                        <div className={`font-mono text-base font-bold tabular-nums ${(overview?.failedLogins24h ?? 0) > 0 ? 'text-amber-300' : 'text-white'}`}>
                          {overview?.failedLogins24h ?? 0}
                        </div>
                        <div className="text-[10px] text-slate-400">Alerts (24h)</div>
                      </div>
                    </div>
                  </div>

                  {/* Verification / MFA / Password Controls */}
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 text-xs font-semibold text-white">
                          <MailCheck className="h-4 w-4 text-purple-400" />
                          Email Verification
                        </span>
                        <span className={`text-[11px] font-medium ${overview?.emailVerified ? 'text-emerald-300' : 'text-amber-300'}`}>
                          {overview?.emailVerified ? 'Verified' : 'Unverified'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400">
                        Verified email protects password recovery and administrator verification.
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {!overview?.emailVerified && (
                          <button
                            type="button"
                            onClick={handleSendVerification}
                            className="rounded-lg bg-purple-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-purple-500"
                          >
                            Send Verification
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={handleRefreshVerification}
                          className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-[11px] text-slate-200 hover:bg-white/10"
                        >
                          Refresh Status
                        </button>
                      </div>
                    </div>

                    <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 text-xs font-semibold text-white">
                          <Smartphone className="h-4 w-4 text-purple-400" />
                          Multi-Factor Auth
                        </span>
                        <span className={`text-[11px] font-medium ${overview?.mfaEnabled ? 'text-emerald-300' : 'text-amber-300'}`}>
                          {overview?.mfaEnabled ? 'Enabled' : 'Not Active'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400">
                        {overview?.mfaEnabled
                          ? 'Second-factor verification is active on this sign-in session.'
                          : 'Protect sign-ins with SMS or authenticator MFA in Firebase Identity Platform.'}
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setShowMfaGuide((v) => !v);
                          if (!showMfaGuide) void recordClientSecurityMilestone('mfa_enrollment_started');
                        }}
                        className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-[11px] text-slate-200 hover:bg-white/10"
                      >
                        {showMfaGuide ? 'Hide Setup Steps' : 'How to Enable MFA'}
                      </button>
                    </div>
                  </div>

                  {showMfaGuide && (
                    <div className="rounded-xl border border-purple-400/25 bg-purple-950/25 p-3 text-[11px] text-slate-300 space-y-1">
                      <div className="font-semibold text-purple-200">Enabling Real MFA</div>
                      <p>1. Open your Google / Firebase Authentication Console and upgrade to Identity Platform.</p>
                      <p>2. Enable Multi-Factor Authentication (TOTP Authenticator App or SMS) for your project.</p>
                      <p>3. Ensure your email address is verified first, then sign in again so OMNIVEX detects your second factor automatically.</p>
                    </div>
                  )}

                  {/* Password & Sign-out Actions */}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handlePasswordReset}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/10"
                    >
                      <KeyRound className="h-3.5 w-3.5 text-purple-400" />
                      Send Password Reset Email
                    </button>
                    <button
                      type="button"
                      onClick={handleRevokeOthers}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/10"
                    >
                      <Laptop className="h-3.5 w-3.5 text-purple-400" />
                      Sign Out Other Devices
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await onSecureSignOut();
                        onClose();
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3.5 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      Secure Logout (All)
                    </button>
                  </div>

                  {/* Recommendations */}
                  {overview && overview.recommendations.length > 0 && (
                    <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3 space-y-1.5">
                      <div className="text-xs font-semibold text-slate-200">Recommended Actions</div>
                      {overview.recommendations.map((rec, i) => (
                        <div key={i} className="flex items-start gap-2 text-[11px] text-slate-400">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                          <span>{rec}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* SESSIONS TAB */}
              {tab === 'sessions' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-medium text-slate-300">
                      Tracked Device Sessions ({sessions.length})
                    </div>
                    <button
                      type="button"
                      onClick={handleRevokeOthers}
                      className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-[11px] text-slate-200 hover:bg-white/10"
                    >
                      Sign Out Others
                    </button>
                  </div>
                  {loading && sessions.length === 0 ? (
                    <div className="flex items-center justify-center py-8 text-xs text-slate-400">
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading sessions…
                    </div>
                  ) : sessions.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-500">No tracked sessions yet.</p>
                  ) : (
                    <div className="divide-y divide-white/10 rounded-xl border border-white/10 bg-white/[0.02]">
                      {sessions.map((s) => (
                        <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="truncate text-xs font-semibold text-white">
                                {s.deviceLabel}
                              </span>
                              {s.isCurrent && (
                                <span className="text-[10px] font-semibold text-emerald-300">
                                  Current
                                </span>
                              )}
                              {s.revokedAt && (
                                <span className="text-[10px] font-medium text-rose-300">
                                  Revoked
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                              {s.ipMasked} · {s.authMethod} · Last seen {formatRelativeTime(s.lastSeenAt)}
                            </div>
                          </div>
                          {!s.revokedAt && !s.isCurrent && (
                            <button
                              type="button"
                              onClick={() => handleRevokeSession(s.id)}
                              className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-medium text-rose-200 hover:bg-rose-500/20"
                            >
                              Revoke
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* ACTIVITY TAB */}
              {tab === 'activity' && (
                <div className="space-y-3">
                  <div className="text-xs font-medium text-slate-300">
                    Recent Security Activity &amp; Alerts
                  </div>
                  {loading && events.length === 0 ? (
                    <div className="flex items-center justify-center py-8 text-xs text-slate-400">
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading activity…
                    </div>
                  ) : events.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-500">No security events recorded yet.</p>
                  ) : (
                    <div className="divide-y divide-white/10 rounded-xl border border-white/10 bg-white/[0.02]">
                      {events.map((ev) => (
                        <div key={ev.id} className="flex items-start gap-2.5 p-3">
                          <div className="mt-1">
                            <SeverityDot severity={ev.severity} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-xs text-slate-100">{ev.summary}</div>
                            <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                              {ev.eventType.replace(/_/g, ' ')} · {ev.ipMasked} · {formatRelativeTime(ev.createdAt)}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* ADMIN SECURITY DASHBOARD TAB */}
              {tab === 'admin' && isAdmin && (
                <div className="space-y-3">
                  <div className="grid grid-cols-4 gap-1 rounded-xl border border-white/10 bg-slate-900/70 p-1">
                    {(
                      [
                        { id: 'users', label: 'Users' },
                        { id: 'events', label: 'Events' },
                        { id: 'audit', label: 'Audit' },
                        { id: 'usage', label: 'API Usage' },
                      ] as const
                    ).map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => setAdminView(v.id)}
                        className={`rounded-lg py-1.5 text-[11px] font-medium transition ${
                          adminView === v.id
                            ? 'bg-purple-600 text-white'
                            : 'text-slate-300 hover:bg-white/5'
                        }`}
                      >
                        {v.label}
                      </button>
                    ))}
                  </div>

                  {adminView === 'users' && (
                    <div className="divide-y divide-white/10 rounded-xl border border-white/10 bg-white/[0.02]">
                      {adminUsers.map((u) => {
                        const isSelf = u.id === profile?.id;
                        return (
                          <div key={u.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="truncate text-xs font-semibold text-white">
                                  {u.displayName || u.email}
                                </span>
                                <span className={`text-[10px] font-semibold ${u.accountStatus === 'suspended' ? 'text-rose-300' : 'text-emerald-300'}`}>
                                  {u.accountStatus}
                                </span>
                              </div>
                              <div className="font-mono text-[10px] text-slate-400">
                                {u.email} · {u.emailVerified ? 'verified' : 'unverified'} · last login {formatRelativeTime(u.lastLoginAt)}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <select
                                value={u.role}
                                disabled={isSelf || busyUserId === u.id}
                                onChange={(e) => handleAdminRoleChange(u, e.target.value as UserRole)}
                                aria-label={`Role for ${u.email}`}
                                className="rounded-lg border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-slate-100 disabled:opacity-50"
                              >
                                <option value="user">User</option>
                                <option value="analyst">Analyst</option>
                                <option value="admin">Admin</option>
                              </select>
                              <button
                                type="button"
                                disabled={isSelf || busyUserId === u.id}
                                onClick={() => handleAdminSuspendToggle(u)}
                                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium disabled:opacity-40 ${
                                  u.accountStatus === 'suspended'
                                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                                    : 'border-rose-500/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25'
                                }`}
                              >
                                {u.accountStatus === 'suspended' ? (
                                  <>
                                    <UserCheck className="h-3 w-3" /> Restore
                                  </>
                                ) : (
                                  <>
                                    <UserX className="h-3 w-3" /> Suspend
                                  </>
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {adminView === 'events' && (
                    <div className="divide-y divide-white/10 rounded-xl border border-white/10 bg-white/[0.02]">
                      {adminEvents.map((ev) => (
                        <div key={ev.id} className="flex items-start gap-2.5 p-3">
                          <div className="mt-1">
                            <SeverityDot severity={ev.severity} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-xs text-slate-100">{ev.summary}</div>
                            <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                              {ev.actorLabel} · {ev.ipMasked} · {formatRelativeTime(ev.createdAt)}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {adminView === 'audit' && (
                    <div className="divide-y divide-white/10 rounded-xl border border-white/10 bg-white/[0.02]">
                      {adminLogs.length === 0 ? (
                        <p className="py-6 text-center text-xs text-slate-500">No administrative actions recorded yet.</p>
                      ) : (
                        adminLogs.map((lg) => (
                          <div key={lg.id} className="p-3">
                            <div className="text-xs font-medium text-white">
                              {lg.action.replace(/_/g, ' ')} {lg.targetLabel ? `→ ${lg.targetLabel}` : ''}
                            </div>
                            <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                              by {lg.actorEmailMasked} · {formatRelativeTime(lg.createdAt)}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {adminView === 'usage' && (
                    <div className="divide-y divide-white/10 rounded-xl border border-white/10 bg-white/[0.02]">
                      {apiUsage.length === 0 ? (
                        <p className="py-6 text-center text-xs text-slate-500">
                          Aggregated 24h API metrics appear here once requests flush (every 60s).
                        </p>
                      ) : (
                        apiUsage.map((m, idx) => (
                          <div key={`${m.routeGroup}-${m.method}-${m.statusBucket}-${idx}`} className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-mono text-[10px] text-purple-300">{m.method}</span>
                              <span className="truncate font-medium text-white">{m.routeGroup}</span>
                              <span className="font-mono text-[10px] text-slate-400">{m.statusBucket}</span>
                            </div>
                            <span className="font-mono tabular-nums text-slate-200">{m.requestCount}</span>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
