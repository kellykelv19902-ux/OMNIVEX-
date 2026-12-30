import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { adminAuth } from '../lib/firebase-admin.ts';
import { getUserByUid } from '../db/repository.ts';

export interface RealtimeEventPayload {
  type:
    | 'connected'
    | 'device:position'
    | 'device:registered'
    | 'device:updated'
    | 'device:revoked'
    | 'geofence:event'
    | 'alert:created'
    | 'alert:acknowledged'
    | 'pong';
  data?: unknown;
  timestamp: string;
}

interface AuthedClient {
  ws: WebSocket;
  userId: number;
  role: string;
  isAlive: boolean;
}

const clients = new Set<AuthedClient>();
let wss: WebSocketServer | null = null;
let heartbeatTimer: NodeJS.Timeout | null = null;

function safeSend(ws: WebSocket, payload: RealtimeEventPayload): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

export function attachWebSocketHub(server: HttpServer): void {
  if (wss) return;
  wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });

  wss.on('connection', (ws) => {
    let client: AuthedClient | null = null;
    const authTimeout = setTimeout(() => {
      if (!client && ws.readyState === WebSocket.OPEN) {
        ws.close(4001, 'Authentication required');
      }
    }, 10_000);

    ws.on('pong', () => {
      if (client) client.isAlive = true;
    });

    ws.on('message', async (raw) => {
      let msg: { type?: string; token?: string };
      try {
        msg = JSON.parse(String(raw)) as { type?: string; token?: string };
      } catch {
        return;
      }

      if (msg.type === 'ping') {
        safeSend(ws, { type: 'pong', timestamp: new Date().toISOString() });
        return;
      }

      if (msg.type === 'auth' && typeof msg.token === 'string' && msg.token.trim()) {
        try {
          const decoded = await adminAuth.verifyIdToken(msg.token.trim(), false);
          const dbUser = await getUserByUid(decoded.uid);
          if (!dbUser || dbUser.accountStatus === 'suspended') {
            ws.close(4003, 'Account unavailable');
            return;
          }
          clearTimeout(authTimeout);
          if (client) {
            clients.delete(client);
          }
          client = {
            ws,
            userId: dbUser.id,
            role: dbUser.role,
            isAlive: true,
          };
          clients.add(client);
          safeSend(ws, {
            type: 'connected',
            data: { userId: dbUser.id, role: dbUser.role },
            timestamp: new Date().toISOString(),
          });
        } catch {
          ws.close(4001, 'Invalid token');
        }
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      if (client) {
        clients.delete(client);
        client = null;
      }
    });

    ws.on('error', () => {
      clearTimeout(authTimeout);
      if (client) {
        clients.delete(client);
        client = null;
      }
    });
  });

  heartbeatTimer = setInterval(() => {
    for (const c of clients) {
      if (!c.isAlive) {
        clients.delete(c);
        try {
          c.ws.terminate();
        } catch {
          // ignore
        }
        continue;
      }
      c.isAlive = false;
      try {
        c.ws.ping();
      } catch {
        // ignore
      }
    }
  }, 30_000);
  heartbeatTimer.unref?.();
}

export function broadcastToUser(
  ownerUserId: number,
  event: Omit<RealtimeEventPayload, 'timestamp'>,
  includeAdmins = true,
): void {
  const payload: RealtimeEventPayload = {
    ...event,
    timestamp: new Date().toISOString(),
  };
  for (const c of clients) {
    if (c.userId === ownerUserId || (includeAdmins && c.role === 'admin')) {
      safeSend(c.ws, payload);
    }
  }
}

export function getConnectedWsCount(): number {
  let count = 0;
  for (const c of clients) {
    if (c.ws.readyState === WebSocket.OPEN) count += 1;
  }
  return count;
}
