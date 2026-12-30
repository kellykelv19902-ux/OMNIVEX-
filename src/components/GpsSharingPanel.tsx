import { useState } from 'react';
import {
  Copy,
  Loader2,
  LocateFixed,
  LogIn,
  LogOut,
  Search,
  Share2,
  ShieldCheck,
  Square,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  LiveGpsState,
  LocationHistoryPoint,
  LocationShare,
  SharedUserPosition,
  UserProfile,
} from '../types/geo.ts';
import {
  sendPasswordReset,
  signInWithEmail,
  signUpWithEmail,
} from '../lib/firebase.ts';
import { formatCoordDecimal } from '../utils/geoMath.ts';

interface GpsSharingPanelProps {
  gps: LiveGpsState;
  onStartTracking: () => void;
  onStopTracking: () => void;
  onUseApproximateLocation: () => void;
  onOpenSearch: () => void;
  onCenterOnGps: () => void;
  onToggleHistoryConsent: (enabled: boolean) => void;
  historyPoints: LocationHistoryPoint[];
  onClearHistory: () => Promise<void>;
  isSignedIn: boolean;
  userEmail: string | null;
  profile: UserProfile | null;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onToggleSharing: (enabled: boolean, label?: string) => Promise<void>;
  myShares: LocationShare[];
  onAuthorizeEmail: (email: string, expiresHours: number) => Promise<void>;
  onRevokeShare: (id: number) => Promise<void>;
  sharedWithMe: SharedUserPosition[];
  onRefreshShared: () => Promise<void>;
  onFlyToShared: (user: SharedUserPosition) => void;
  onOpenSecurityCenter: () => void;
}

export default function GpsSharingPanel({
  gps,
  onStartTracking,
  onStopTracking,
  onUseApproximateLocation,
  onOpenSearch,
  onCenterOnGps,
  onToggleHistoryConsent,
  historyPoints,
  onClearHistory,
  isSignedIn,
  userEmail,
  profile,
  onSignIn,
  onSignOut,
  onToggleSharing,
  myShares,
  onAuthorizeEmail,
  onRevokeShare,
  sharedWithMe,
  onRefreshShared,
  onFlyToShared,
  onOpenSecurityCenter,
}: GpsSharingPanelProps) {
  const [emailInput, setEmailInput] = useState('');
  const [expiresHours, setExpiresHours] = useState(24);
  const [shareLabel, setShareLabel] = useState(profile?.shareLabel ?? '');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Email/password authentication state (real Firebase Auth)
  const [authMode, setAuthMode] = useState<'login' | 'signup' | 'reset'>('login');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authName, setAuthName] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authMsg, setAuthMsg] = useState<string | null>(null);
  const [authErr, setAuthErr] = useState<string | null>(null);

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthErr(null);
    setAuthMsg(null);
    try {
      if (authMode === 'reset') {
        await sendPasswordReset(authEmail);
        setAuthMsg('If an account exists for that email, a password reset link has been sent.');
      } else if (authMode === 'signup') {
        await signUpWithEmail(authEmail, authPassword, authName);
        setAuthMsg('Account created. Check your inbox to verify your email.');
      } else {
        await signInWithEmail(authEmail, authPassword);
      }
      setAuthPassword('');
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/weak-password') setAuthErr('Password must be at least 6 characters.');
      else if (code === 'auth/email-already-in-use') setAuthErr('An account already exists with this email.');
      else if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
        setAuthErr('Invalid email or password.');
      } else if (code === 'auth/too-many-requests') {
        setAuthErr('Too many attempts. Please wait a moment and try again.');
      } else if (code === 'auth/operation-not-allowed') {
        setAuthErr('Email sign-in is not enabled in Firebase Console yet. Use Google Sign-In below.');
      } else {
        setAuthErr('Authentication failed. Please check your details and try again.');
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleAuthorize = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailInput.trim()) return;
    setSubmitting(true);
    setStatusMsg(null);
    try {
      await onAuthorizeEmail(emailInput.trim(), expiresHours);
      setEmailInput('');
      setStatusMsg('Authorized viewer added.');
    } catch {
      setStatusMsg('Could not add viewer. Check email format.');
    } finally {
      setSubmitting(false);
    }
  };

  const copyShareUrl = (token: string) => {
    const url = `${window.location.origin}/?share=${encodeURIComponent(token)}`;
    navigator.clipboard?.writeText(url).then(() => {
      setStatusMsg('Share link copied to clipboard.');
    });
  };

  return (
    <div className="space-y-4">
      {/* Live Device GPS Control */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="text-xs font-medium text-slate-300">Live Device GPS</div>
          <span className="font-mono text-[11px] text-slate-400">
            {gps.locating
              ? 'Locating…'
              : gps.active
                ? 'GPS active'
                : gps.source === 'ip'
                  ? 'Approximate (IP)'
                  : 'Stopped'}
          </span>
        </div>

        <div className="flex gap-2">
          {!gps.active ? (
            <button
              onClick={onStartTracking}
              disabled={Boolean(gps.locating)}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-purple-600 py-2 text-xs font-semibold text-white transition hover:bg-purple-500 disabled:opacity-60"
            >
              {gps.locating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <LocateFixed className="h-3.5 w-3.5" />
              )}
              {gps.locating ? 'Finding…' : 'Find My Location'}
            </button>
          ) : (
            <button
              onClick={onStopTracking}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/20 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/30"
            >
              <Square className="h-3.5 w-3.5" />
              Stop Tracking
            </button>
          )}
          {gps.lat !== null && gps.lng !== null && (
            <button
              onClick={onCenterOnGps}
              className="rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/10"
            >
              Locate
            </button>
          )}
        </div>

        {/* Fallback controls when exact device GPS is unavailable/blocked */}
        <div className="grid grid-cols-2 gap-1.5">
          <button
            onClick={onUseApproximateLocation}
            disabled={Boolean(gps.locating)}
            className="flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 transition hover:border-violet-400/40 hover:bg-violet-500/10 hover:text-violet-200 disabled:opacity-50 whitespace-nowrap"
          >
            <LocateFixed className="h-3 w-3 text-violet-400" />
            Approx. Area (IP)
          </button>
          <button
            onClick={onOpenSearch}
            className="flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 transition hover:border-violet-400/40 hover:bg-violet-500/10 hover:text-violet-200 whitespace-nowrap"
          >
            <Search className="h-3 w-3 text-violet-400" />
            Search City
          </button>
        </div>

        {gps.error && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            {gps.error}
          </div>
        )}

        {gps.source === 'ip' && gps.approxLabel && (
          <div className="rounded-lg border border-violet-500/30 bg-violet-500/10 px-3 py-1.5 text-[11px] text-violet-200">
            Showing approximate network area: <span className="font-semibold text-white">{gps.approxLabel}</span>
          </div>
        )}

        {gps.lat !== null && gps.lng !== null && (
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 border-y border-white/10 py-2.5 text-xs">
            <div>
              <div className="text-[10px] text-slate-500">
                {gps.source === 'ip' ? 'Approx. Center' : 'Position'}
              </div>
              <div className="font-mono tabular-nums text-slate-200">
                {formatCoordDecimal(gps.lat, gps.lng)}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-500">Accuracy</div>
              <div className="font-mono tabular-nums text-slate-200">
                ±{gps.accuracyM ? (gps.accuracyM >= 1000 ? `${(gps.accuracyM / 1000).toFixed(1)} km` : `${Math.round(gps.accuracyM)} m`) : '—'}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-500">Speed</div>
              <div className="font-mono tabular-nums text-slate-200">
                {gps.speedMps !== null ? `${(gps.speedMps * 3.6).toFixed(1)} km/h` : '—'}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-500">Altitude / Heading</div>
              <div className="font-mono tabular-nums text-slate-200">
                {gps.altitudeM !== null ? `${Math.round(gps.altitudeM)} m` : '—'} ·{' '}
                {gps.headingDeg !== null ? `${Math.round(gps.headingDeg)}°` : '—'}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Consent-Based Location History */}
      <div className="border-t border-white/10 pt-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-xs font-medium text-white">Location History (Consent)</div>
            <p className="text-[11px] text-slate-400">
              Only records GPS breadcrumbs when toggled on while signed in.
            </p>
          </div>
          <button
            type="button"
            disabled={!isSignedIn}
            onClick={() => onToggleHistoryConsent(!gps.consentHistory)}
            className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full border transition disabled:opacity-40 ${
              gps.consentHistory
                ? 'border-purple-500 bg-purple-600'
                : 'border-white/15 bg-slate-800'
            }`}
          >
            <span
              className={`absolute top-0.5 h-3.5 w-3.5 rounded-full bg-white transition-transform ${
                gps.consentHistory ? 'translate-x-4' : 'translate-x-0.5'
              }`}
            />
          </button>
        </div>

        {isSignedIn && (
          <div className="mt-2 flex items-center justify-between text-xs text-slate-400">
            <span className="font-mono tabular-nums">
              {historyPoints.length} recorded points
            </span>
            {historyPoints.length > 0 && (
              <button
                onClick={onClearHistory}
                className="inline-flex items-center gap-1 text-rose-400 hover:text-rose-300"
              >
                <Trash2 className="h-3 w-3" /> Clear
              </button>
            )}
          </div>
        )}
      </div>

      {/* Account & Consent-Based Sharing */}
      <div className="border-t border-white/10 pt-3 space-y-3">
        {!isSignedIn ? (
          <div className="space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
            <div className="text-center">
              <ShieldCheck className="mx-auto h-5 w-5 text-purple-400" />
              <div className="mt-1 text-xs font-semibold text-white">
                {authMode === 'signup'
                  ? 'Create OMNIVEX Account'
                  : authMode === 'reset'
                    ? 'Reset Password'
                    : 'Sign In to OMNIVEX'}
              </div>
              <p className="mt-0.5 text-[11px] text-slate-400">
                Save pins, manage active devices, and control sharing securely.
              </p>
            </div>

            <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-900/70 p-0.5 text-[10px] font-medium">
              {(
                [
                  { id: 'login', label: 'Sign In' },
                  { id: 'signup', label: 'Register' },
                  { id: 'reset', label: 'Reset' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setAuthMode(m.id);
                    setAuthErr(null);
                    setAuthMsg(null);
                  }}
                  className={`rounded-md py-1 transition ${
                    authMode === m.id ? 'bg-purple-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <form onSubmit={handleEmailAuth} className="space-y-2">
              {authMode === 'signup' && (
                <input
                  type="text"
                  value={authName}
                  onChange={(e) => setAuthName(e.target.value)}
                  placeholder="Display name"
                  maxLength={60}
                  className="w-full rounded-lg border border-white/15 bg-slate-900 px-2.5 py-2 text-xs text-white placeholder-slate-500 focus:border-purple-500 focus:outline-none"
                />
              )}
              <input
                type="email"
                required
                autoComplete="email"
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                placeholder="Email address"
                className="w-full rounded-lg border border-white/15 bg-slate-900 px-2.5 py-2 text-xs text-white placeholder-slate-500 focus:border-purple-500 focus:outline-none"
              />
              {authMode !== 'reset' && (
                <input
                  type="password"
                  required
                  minLength={6}
                  autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'}
                  value={authPassword}
                  onChange={(e) => setAuthPassword(e.target.value)}
                  placeholder="Password (min. 6 characters)"
                  className="w-full rounded-lg border border-white/15 bg-slate-900 px-2.5 py-2 text-xs text-white placeholder-slate-500 focus:border-purple-500 focus:outline-none"
                />
              )}
              {authErr && <p className="text-[11px] text-rose-300">{authErr}</p>}
              {authMsg && <p className="text-[11px] text-emerald-300">{authMsg}</p>}
              <button
                type="submit"
                disabled={authBusy}
                className="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-lg bg-purple-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-purple-500 disabled:opacity-60"
              >
                {authBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {authMode === 'signup'
                  ? 'Create Account'
                  : authMode === 'reset'
                    ? 'Send Reset Link'
                    : 'Sign In'}
              </button>
            </form>

            <div className="flex items-center gap-2 text-[10px] text-slate-500">
              <span className="h-px flex-1 bg-white/10" />
              <span>or</span>
              <span className="h-px flex-1 bg-white/10" />
            </div>

            <button
              type="button"
              onClick={onSignIn}
              className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-xs font-semibold text-white transition hover:bg-white/10"
            >
              <LogIn className="h-3.5 w-3.5 text-purple-300" />
              Continue with Google
            </button>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                  <span>Signed in</span>
                  {profile?.role === 'admin' && (
                    <span className="font-semibold text-purple-300">· Admin</span>
                  )}
                </div>
                <div className="truncate font-medium text-white">{userEmail}</div>
                <div className={`text-[10px] ${profile?.emailVerified ? 'text-emerald-300' : 'text-amber-300'}`}>
                  {profile?.emailVerified ? 'Email verified' : 'Email not yet verified'}
                </div>
              </div>
              <button
                onClick={onSignOut}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] text-slate-300 hover:bg-white/10"
              >
                <LogOut className="h-3 w-3" /> Sign out
              </button>
            </div>

            <button
              type="button"
              onClick={onOpenSecurityCenter}
              className="flex min-h-[42px] w-full items-center justify-between gap-2 rounded-xl border border-purple-400/35 bg-purple-600/15 px-3 py-2 text-left text-xs font-semibold text-purple-100 transition hover:bg-purple-600/25"
            >
              <span className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-purple-300" />
                Security Center
              </span>
              <span className="text-[10px] font-medium text-purple-300">
                {profile?.role === 'admin' ? 'Sessions & Admin' : 'Sessions & Alerts'}
              </span>
            </button>

            {/* Sharing Master Switch */}
            <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-white">
                  <Share2 className="h-3.5 w-3.5 text-purple-400" />
                  Share My Live Location
                </div>
                <button
                  type="button"
                  onClick={() => onToggleSharing(!profile?.sharingEnabled, shareLabel || undefined)}
                  className={`relative h-5 w-9 shrink-0 rounded-full border transition ${
                    profile?.sharingEnabled
                      ? 'border-purple-500 bg-purple-600'
                      : 'border-white/15 bg-slate-800'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 h-3.5 w-3.5 rounded-full bg-white transition-transform ${
                      profile?.sharingEnabled ? 'translate-x-4' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>
              <input
                type="text"
                value={shareLabel}
                onChange={(e) => setShareLabel(e.target.value)}
                onBlur={() => {
                  if (profile?.sharingEnabled) {
                    onToggleSharing(true, shareLabel || undefined);
                  }
                }}
                placeholder="Display label (e.g., Lagos field team)"
                className="w-full rounded-lg border border-white/10 bg-slate-900 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-purple-500 focus:outline-none"
              />
            </div>

            {/* Authorize Viewer Form */}
            <form onSubmit={handleAuthorize} className="space-y-2">
              <div className="text-xs font-medium text-slate-300">Authorize Viewer Email</div>
              <div className="flex gap-1.5">
                <input
                  type="email"
                  required
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="colleague@example.com"
                  className="min-w-0 flex-1 rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-purple-500 focus:outline-none"
                />
                <select
                  value={expiresHours}
                  onChange={(e) => setExpiresHours(Number(e.target.value))}
                  className="rounded-lg border border-white/15 bg-slate-900 px-2 py-1.5 text-xs text-slate-200 focus:outline-none"
                >
                  <option value={1}>1h</option>
                  <option value={24}>24h</option>
                  <option value={168}>7d</option>
                </select>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-purple-500 disabled:opacity-50"
                >
                  Allow
                </button>
              </div>
              {statusMsg && <p className="text-[11px] text-purple-300">{statusMsg}</p>}
            </form>

            {/* Active Share Grants */}
            {myShares.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] text-slate-400">Your Active Shares</div>
                {myShares.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-slate-100">{s.authorizedEmail}</div>
                      <div className="text-[10px] text-slate-500">
                        {s.expiresAt
                          ? `Expires ${new Date(s.expiresAt).toLocaleString()}`
                          : 'Active'}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        onClick={() => copyShareUrl(s.shareToken)}
                        title="Copy share link"
                        className="rounded p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => onRevokeShare(s.id)}
                        title="Revoke share"
                        className="rounded p-1.5 text-rose-400 hover:bg-rose-500/20"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Shared With Me */}
            <div className="border-t border-white/10 pt-3">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-medium text-slate-300">
                  <Users className="h-3.5 w-3.5 text-orange-400" />
                  Shared With Me
                </span>
                <button
                  onClick={onRefreshShared}
                  className="text-[11px] text-purple-400 hover:text-purple-300"
                >
                  Refresh
                </button>
              </div>
              {sharedWithMe.length === 0 ? (
                <p className="text-[11px] text-slate-500">
                  No users are actively sharing their live location with {userEmail}.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {sharedWithMe.map((u) => (
                    <button
                      key={u.id}
                      onClick={() => onFlyToShared(u)}
                      className="w-full rounded-lg border border-orange-500/25 bg-orange-500/10 px-2.5 py-2 text-left text-xs transition hover:bg-orange-500/20"
                    >
                      <div className="font-medium text-orange-100">
                        {u.shareLabel || u.displayName || u.email}
                      </div>
                      <div className="font-mono text-[10px] tabular-nums text-orange-200/80">
                        {u.lastLat !== null && u.lastLng !== null
                          ? formatCoordDecimal(u.lastLat, u.lastLng)
                          : 'Waiting for GPS fix…'}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
