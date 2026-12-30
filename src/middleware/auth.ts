import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';
import {
  getOrCreateUser,
  logSecurityEvent,
  touchUserSession,
} from '../db/repository.ts';
import {
  computeSessionKey,
  getClientIp,
  maskEmail,
  maskIp,
  parseDeviceInfo,
} from './security.ts';

export interface DbUserContext {
  id: number;
  uid: string;
  email: string;
  displayName: string | null;
  role: string;
  accountStatus: string;
  emailVerified: boolean;
  mfaEnabled: boolean;
  sharingEnabled: boolean;
  shareLabel: string | null;
  lastLat: number | null;
  lastLng: number | null;
  lastAccuracyM: number | null;
  lastUpdatedAt: Date | null;
  lastLoginAt: Date | null;
}

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  dbUser?: DbUserContext;
  sessionKey?: string;
  ipMasked?: string;
  deviceLabel?: string;
  authMethod?: string;
}

let revocationCheckDisabledUntil = 0;

function hasRemoteRevocationConfig(): boolean {
  return (
    Boolean(process.env['GOOGLE_APPLICATION_CREDENTIALS']?.trim()) ||
    process.env['FIREBASE_CHECK_REVOKED'] === 'true'
  );
}

function isRevocationInfraError(error: unknown): boolean {
  const err = error as { code?: string; message?: string } | null;
  const code = String(err?.code ?? '').toLowerCase();
  const msg = String(err?.message ?? '').toLowerCase();
  if (
    code === 'auth/id-token-revoked' ||
    code === 'auth/id-token-expired' ||
    code === 'auth/user-disabled' ||
    code === 'auth/argument-error' ||
    code === 'auth/invalid-id-token'
  ) {
    return false;
  }
  return (
    code === 'app/invalid-credential' ||
    code === 'auth/insufficient-permission' ||
    code === 'auth/internal-error' ||
    code === 'auth/network-request-failed' ||
    msg.includes('credential') ||
    msg.includes('default credentials') ||
    msg.includes('metadata') ||
    msg.includes('access token') ||
    msg.includes('insufficient authentication') ||
    msg.includes('permission denied') ||
    msg.includes('unauthenticated')
  );
}

async function verifyFirebaseToken(token: string): Promise<DecodedIdToken> {
  if (!hasRemoteRevocationConfig() || Date.now() < revocationCheckDisabledUntil) {
    return adminAuth.verifyIdToken(token, false);
  }
  try {
    return await adminAuth.verifyIdToken(token, true);
  } catch (error) {
    if (!isRevocationInfraError(error)) {
      throw error;
    }
    revocationCheckDisabledUntil = Date.now() + 10 * 60_000;
    return adminAuth.verifyIdToken(token, false);
  }
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const ipMasked = maskIp(getClientIp(req));
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing token' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Empty token' });
    return;
  }

  let decoded: DecodedIdToken;
  try {
    decoded = await verifyFirebaseToken(token);
  } catch (error) {
    const code = (error as { code?: string })?.code ?? 'invalid_token';
    void logSecurityEvent({
      eventType: 'login_failed',
      severity: 'warning',
      summary:
        code === 'auth/id-token-revoked'
          ? 'Blocked request using a revoked sign-in token.'
          : code === 'auth/id-token-expired'
            ? 'Rejected expired authentication token.'
            : 'Rejected invalid or expired authentication token.',
      actorLabel: 'anonymous',
      ipMasked,
    });
    res.status(401).json({
      error:
        code === 'auth/id-token-revoked'
          ? 'Session has been revoked. Please sign in again.'
          : code === 'auth/id-token-expired'
            ? 'Session expired. Please sign in again.'
            : 'Unauthorized: Invalid token',
    });
    return;
  }

  try {
    const email = decoded.email ?? '';
    const displayName = typeof decoded.name === 'string' ? decoded.name : null;
    const emailVerified = Boolean(decoded.email_verified);
    const firebaseClaim = (decoded as DecodedIdToken & {
      firebase?: { sign_in_provider?: string; sign_in_second_factor?: string };
    }).firebase;
    const mfaEnabled = Boolean(firebaseClaim?.sign_in_second_factor);
    const authMethod = firebaseClaim?.sign_in_provider || 'firebase';
    const device = parseDeviceInfo(String(req.headers['user-agent'] ?? ''));
    const sessionKey = computeSessionKey(decoded.uid, decoded.auth_time || 0, device.userAgentHash);

    const { user: dbUser, isNew } = await getOrCreateUser(decoded.uid, email, displayName, {
      emailVerified,
      mfaEnabled,
    });

    if (dbUser.accountStatus === 'suspended') {
      void logSecurityEvent({
        userId: dbUser.id,
        eventType: 'access_denied',
        severity: 'warning',
        summary: 'Blocked API access for suspended account.',
        actorLabel: maskEmail(dbUser.email),
        ipMasked,
      });
      res.status(403).json({
        error: 'This account has been suspended by an administrator.',
      });
      return;
    }

    const sessionState = await touchUserSession({
      userId: dbUser.id,
      sessionKey,
      deviceLabel: device.deviceLabel,
      browser: device.browser,
      os: device.os,
      ipMasked,
      userAgentHash: device.userAgentHash,
      authMethod,
    });

    if (sessionState.revoked) {
      res.status(401).json({ error: 'This device session has been signed out. Please sign in again.' });
      return;
    }

    if (isNew || sessionState.created) {
      void logSecurityEvent({
        userId: dbUser.id,
        eventType: 'login_success',
        severity: 'info',
        summary: isNew
          ? `Account created and signed in via ${authMethod} (${device.deviceLabel}).`
          : `New active session started via ${authMethod} (${device.deviceLabel}).`,
        actorLabel: maskEmail(dbUser.email),
        ipMasked,
      });
    }

    req.user = decoded;
    req.dbUser = dbUser;
    req.sessionKey = sessionKey;
    req.ipMasked = ipMasked;
    req.deviceLabel = device.deviceLabel;
    req.authMethod = authMethod;
    next();
  } catch (err) {
    console.error('Auth context resolution error:', err instanceof Error ? err.message : String(err));
    res.status(500).json({ error: 'Unable to verify session right now.' });
  }
};

export const requireAdmin = (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): void => {
  if (!req.dbUser) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  if (req.dbUser.role !== 'admin') {
    void logSecurityEvent({
      userId: req.dbUser.id,
      eventType: 'access_denied',
      severity: 'warning',
      summary: `Blocked unauthorized admin request to ${req.method} ${req.path}.`,
      actorLabel: maskEmail(req.dbUser.email),
      ipMasked: req.ipMasked ?? 'Hidden',
    });
    res.status(403).json({ error: 'Forbidden: Administrator access required.' });
    return;
  }
  next();
};
