import { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';

export type SocketStatus = 'connected' | 'connecting' | 'disconnected';

export interface SocketEventMessage {
  type: string;
  data?: unknown;
  timestamp: string;
}

export function useOmnivexSocket(
  authUser: User | null,
  onEvent: (msg: SocketEventMessage) => void,
): SocketStatus {
  const [status, setStatus] = useState<SocketStatus>('disconnected');
  const handlerRef = useRef(onEvent);
  handlerRef.current = onEvent;

  useEffect(() => {
    if (!authUser) {
      setStatus('disconnected');
      return;
    }

    let cancelled = false;
    let ws: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    let attempt = 0;

    const connect = async () => {
      if (cancelled) return;
      setStatus('connecting');
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}/ws`;
      try {
        const token = await authUser.getIdToken();
        if (cancelled) return;

        ws = new WebSocket(url);

        ws.onopen = () => {
          if (cancelled || !ws) return;
          ws.send(JSON.stringify({ type: 'auth', token }));
          pingTimer = setInterval(() => {
            if (ws && ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'ping' }));
            }
          }, 25_000);
        };

        ws.onmessage = (ev) => {
          try {
            const parsed = JSON.parse(String(ev.data)) as SocketEventMessage;
            if (parsed.type === 'connected') {
              attempt = 0;
              setStatus('connected');
            }
            if (parsed.type !== 'pong') {
              handlerRef.current(parsed);
            }
          } catch {
            // ignore malformed frame
          }
        };

        ws.onclose = () => {
          if (pingTimer) {
            clearInterval(pingTimer);
            pingTimer = null;
          }
          if (cancelled) return;
          setStatus('disconnected');
          attempt += 1;
          const delayMs = Math.min(20_000, 1500 * Math.pow(1.6, Math.min(attempt, 6)));
          retryTimer = setTimeout(() => void connect(), delayMs);
        };

        ws.onerror = () => {
          // onclose handles reconnect
        };
      } catch {
        setStatus('disconnected');
      }
    };

    void connect();

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (pingTimer) clearInterval(pingTimer);
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
    };
  }, [authUser]);

  return status;
}
