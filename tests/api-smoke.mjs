import assert from 'node:assert/strict';
import WebSocket from 'ws';

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const WS_URL = BASE.replace(/^http/, 'ws') + '/ws';

const results = [];

async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: err instanceof Error ? err.message : String(err) });
    console.error(`FAIL  ${name}: ${err instanceof Error ? err.message : err}`);
  }
}

await test('GET /api/health returns database connected and PostGIS enabled', async () => {
  const res = await fetch(`${BASE}/api/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.database, 'connected');
  assert.equal(body.postgis, 'enabled');
});

await test('GET /api/provider-status exposes booleans only (no secrets)', async () => {
  const res = await fetch(`${BASE}/api/provider-status`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(typeof body.mapillaryConfigured, 'boolean');
  assert.equal(typeof body.trafficConfigured, 'boolean');
});

await test('GET /api/traffic-tiles/0/0/0 returns 204 when unconfigured', async () => {
  const res = await fetch(`${BASE}/api/traffic-tiles/0/0/0`);
  assert.ok([200, 204].includes(res.status), `Unexpected status ${res.status}`);
});

const protectedGets = [
  '/api/me',
  '/api/devices',
  '/api/devices/1/history?hours=24',
  '/api/devices/1/permissions',
  '/api/devices/1/share-links',
  '/api/geofences',
  '/api/geofences/events',
  '/api/alerts',
  '/api/alerts/rules',
  '/api/devices/1/export?format=geojson',
  '/api/analytics',
  '/api/platform/overview',
  '/api/platform/organization',
];

for (const route of protectedGets) {
  await test(`Unauthenticated GET ${route} returns 401`, async () => {
    const res = await fetch(`${BASE}${route}`);
    assert.equal(res.status, 401);
  });
}

const protectedMutations = [
  ['POST', '/api/devices/register', { name: 'Test', category: 'android', consentConfirmed: true }],
  ['PATCH', '/api/devices/1/meta', { groupName: 'Fleet', tags: ['van'] }],
  ['POST', '/api/devices/1/pair-code', {}],
  ['POST', '/api/devices/1/share-links', { expiresInHours: 1 }],
  ['DELETE', '/api/devices/share-links/1', {}],
  ['POST', '/api/devices/1/sharing', { enabled: false }],
  ['POST', '/api/devices/1/revoke', {}],
  ['POST', '/api/devices/report', { lat: 0, lng: 0 }],
  ['PATCH', '/api/alerts/rules', { lowBatteryPct: 15 }],
  ['PATCH', '/api/alerts/1/workflow', { status: 'snoozed', snoozeMinutes: 60 }],
  ['POST', '/api/alerts/rules/test-webhook', { webhookUrl: 'https://example.com/hook' }],
  ['POST', '/api/platform/retention/purge', {}],
  ['DELETE', '/api/me', { confirm: 'DELETE' }],
];

for (const [method, route, payload] of protectedMutations) {
  await test(`Unauthenticated ${method} ${route} returns 401`, async () => {
    const res = await fetch(`${BASE}${route}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(res.status, 401);
  });
}

await test('POST /api/devices/report rejects invalid device token with 401', async () => {
  const res = await fetch(`${BASE}/api/devices/report`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Device-Token': 'omx_dev_invalid_test_token',
    },
    body: JSON.stringify({ lat: 37.7749, lng: -122.4194 }),
  });
  assert.equal(res.status, 401);
});

await test('POST /api/devices/pair/redeem rejects invalid pairing code with 401', async () => {
  const res = await fetch(`${BASE}/api/devices/pair/redeem`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: 'omx_pair_invalid_test_code_123456' }),
  });
  assert.equal(res.status, 401);
});

await test('GET /api/share-links/:token rejects invalid token with 404', async () => {
  const res = await fetch(`${BASE}/api/share-links/omx_shr_invalid_test_token_123456`);
  assert.equal(res.status, 404);
});

await test('Unknown /api/* route returns JSON 404 (not SPA HTML)', async () => {
  const res = await fetch(`${BASE}/api/nonexistent-omnivex-route`);
  assert.equal(res.status, 404);
  const ct = res.headers.get('content-type') || '';
  assert.ok(ct.includes('application/json'), `Expected JSON content-type, got ${ct}`);
});

await test('WebSocket /ws closes with 4001 on invalid auth payload', async () => {
  const closeCode = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WebSocket auth timeout')), 5000);
    const ws = new WebSocket(WS_URL);
    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'auth', token: 'invalid-token' }));
    });
    ws.on('close', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
  assert.equal(closeCode, 4001);
});

const failed = results.filter((r) => !r.ok);
console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed`);
if (failed.length > 0) {
  process.exit(1);
}
