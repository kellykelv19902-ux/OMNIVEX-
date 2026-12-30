import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const DEFAULT_ADMIN_EMAIL = 'kellykelv19902@gmail.com';

export function getAdminAllowlist(): Set<string> {
  const configured = (process.env['OMNIVEX_ADMIN_EMAILS'] ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const set = new Set<string>(configured);
  set.add(DEFAULT_ADMIN_EMAIL);
  return set;
}

export function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

export function maskIp(ip: string): string {
  if (!ip || ip === 'unknown') return 'Hidden';
  const cleaned = ip.replace(/^::ffff:/, '');
  if (cleaned.includes('.')) {
    const parts = cleaned.split('.');
    if (parts.length === 4) {
      return `${parts[0]}.${parts[1]}.x.x`;
    }
  }
  if (cleaned.includes(':')) {
    const parts = cleaned.split(':').filter(Boolean);
    return `${parts.slice(0, 2).join(':')}:xxxx::`;
  }
  return 'Masked';
}

export function maskEmail(email: string): string {
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.indexOf('@');
  if (at <= 0) return 'account';
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  if (local.length <= 2) return `${local[0] ?? '*'}***@${domain}`;
  return `${local.slice(0, 2)}***@${domain}`;
}

export function hashValue(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex').slice(0, 24);
}

export function parseDeviceInfo(userAgent: string): {
  browser: string;
  os: string;
  deviceLabel: string;
  userAgentHash: string;
} {
  const ua = (userAgent || '').slice(0, 500);
  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome/i.test(ua)) browser = 'Safari';
  else if (/curl/i.test(ua)) browser = 'CLI Client';

  let os = 'Unknown OS';
  if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  const isMobile = /Mobile|Android|iPhone/i.test(ua);
  const deviceLabel = isMobile ? `${os} Phone · ${browser}` : `${os} · ${browser}`;
  return {
    browser,
    os,
    deviceLabel,
    userAgentHash: hashValue(ua || 'unknown-ua'),
  };
}

export function computeSessionKey(uid: string, authTimeSec: number, uaHash: string): string {
  return hashValue(`${uid}:${authTimeSec}:${uaHash}`);
}

export function isSafeExternalUrl(raw: string | undefined | null): boolean {
  if (!raw) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Security Headers Middleware (safe for AI Studio iframe + Google Maps/Auth)
// ---------------------------------------------------------------------------
export function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.removeHeader('X-Powered-By');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  // Allow Google Sign-In popup windows to communicate back safely
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  // Restrict high-risk browser APIs while preserving geolocation & fullscreen for Earth
  res.setHeader(
    'Permissions-Policy',
    'camera=(), microphone=(), payment=(), usb=(), magnetometer=(), gyroscope=(), geolocation=(self), fullscreen=(self)',
  );

  const csp = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://maps.googleapis.com https://apis.google.com https://www.gstatic.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "worker-src 'self' blob:",
    "connect-src 'self' https: wss:",
    "frame-src 'self' https://accounts.google.com https://*.firebaseapp.com https://*.google.com",
  ].join('; ');
  res.setHeader('Content-Security-Policy', csp);

  const proto = _req.headers['x-forwarded-proto'];
  if (proto === 'https' || _req.secure) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

// ---------------------------------------------------------------------------
// CSRF / Origin Verification for State-Changing API Requests
// ---------------------------------------------------------------------------
const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function originGuard(req: Request, res: Response, next: NextFunction): void {
  if (!req.path.startsWith('/api/') || !STATE_CHANGING_METHODS.has(req.method)) {
    next();
    return;
  }
  const origin = req.headers.origin;
  if (!origin) {
    next();
    return;
  }
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const rawHost = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    if (originHost === rawHost) {
      next();
      return;
    }
    const appUrl = process.env['APP_URL'];
    if (appUrl) {
      const configuredHost = new URL(appUrl).host.toLowerCase();
      if (originHost === configuredHost) {
        next();
        return;
      }
    }
    res.status(403).json({ error: 'Cross-origin request blocked.' });
    return;
  } catch {
    res.status(403).json({ error: 'Invalid request origin.' });
  }
}

// ---------------------------------------------------------------------------
// Sliding-Window In-Memory Rate Limiter
// ---------------------------------------------------------------------------
interface Bucket {
  count: number;
  resetAt: number;
}

export function createRateLimiter(opts: {
  name: string;
  windowMs: number;
  maxRequests: number;
  onLimit?: (req: Request) => void;
}) {
  const buckets = new Map<string, Bucket>();
  let lastPrune = Date.now();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    if (now - lastPrune > opts.windowMs) {
      lastPrune = now;
      for (const [k, b] of buckets.entries()) {
        if (b.resetAt <= now) buckets.delete(k);
      }
    }

    const ipHash = hashValue(`${opts.name}:${getClientIp(req)}`);
    let bucket = buckets.get(ipHash);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + opts.windowMs };
      buckets.set(ipHash, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, opts.maxRequests - bucket.count);
    res.setHeader('X-RateLimit-Limit', String(opts.maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > opts.maxRequests) {
      const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      opts.onLimit?.(req);
      res.status(429).json({
        error: 'Too many requests. Please slow down and try again shortly.',
        retryAfterSeconds: retryAfter,
      });
      return;
    }
    next();
  };
}

// ---------------------------------------------------------------------------
// Lightweight API Usage Aggregator (no PII, no bodies, no query strings)
// ---------------------------------------------------------------------------
interface MetricKeyData {
  routeGroup: string;
  method: string;
  statusBucket: string;
  count: number;
}
const pendingMetrics = new Map<string, MetricKeyData>();

export function classifyRouteGroup(path: string): string {
  if (path.startsWith('/api/admin')) return 'admin';
  if (path.startsWith('/api/security')) return 'security';
  if (path.startsWith('/api/beacon')) return 'beacon';
  if (path.startsWith('/api/shares')) return 'shares';
  if (path.startsWith('/api/location')) return 'location';
  if (path.startsWith('/api/markers') || path.startsWith('/api/saved-routes') || path === '/api/me') {
    return 'workspace';
  }
  if (
    path.startsWith('/api/search') ||
    path.startsWith('/api/reverse') ||
    path.startsWith('/api/nearby') ||
    path.startsWith('/api/route')
  ) {
    return 'geo-proxy';
  }
  if (
    path.startsWith('/api/elevation') ||
    path.startsWith('/api/weather') ||
    path.startsWith('/api/radar') ||
    path.startsWith('/api/street-imagery') ||
    path.startsWith('/api/iss')
  ) {
    return 'telemetry';
  }
  return 'other';
}

export function apiMetricsMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (!req.path.startsWith('/api/')) {
    next();
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  res.on('finish', () => {
    const routeGroup = classifyRouteGroup(req.path);
    const method = req.method.toUpperCase().slice(0, 10);
    const statusBucket =
      res.statusCode >= 500
        ? '5xx'
        : res.statusCode >= 400
          ? '4xx'
          : res.statusCode >= 300
            ? '3xx'
            : '2xx';
    const key = `${routeGroup}|${method}|${statusBucket}`;
    const existing = pendingMetrics.get(key);
    if (existing) {
      existing.count += 1;
    } else if (pendingMetrics.size < 120) {
      pendingMetrics.set(key, { routeGroup, method, statusBucket, count: 1 });
    }
  });
  next();
}

export function drainPendingApiMetrics(): MetricKeyData[] {
  if (pendingMetrics.size === 0) return [];
  const items = Array.from(pendingMetrics.values());
  pendingMetrics.clear();
  return items;
}
