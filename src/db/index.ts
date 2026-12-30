import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

const TRANSIENT_IDLE_CODES = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  '57P01', // admin_shutdown (e.g., scale-to-zero / restart)
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now
  '08003', // connection_does_not_exist
  '08006', // connection_failure
]);

function isTransientIdleDisconnect(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; message?: string };
  if (e.code && TRANSIENT_IDLE_CODES.has(e.code)) return true;
  const msg = e.message ?? '';
  return (
    msg.includes('Connection terminated unexpectedly') ||
    msg.includes('Connection terminated due to connection timeout') ||
    msg.includes('Client has encountered a connection error') ||
    msg.includes('terminating connection due to administrator command')
  );
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: process.env['SQL_HOST'],
      user: process.env['SQL_USER'],
      password: process.env['SQL_PASSWORD'],
      database: process.env['SQL_DB_NAME'],
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 15_000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000,
    });

    global._postgresPool.on('error', (err) => {
      // pg.Pool automatically evicts failed idle clients and opens fresh ones on demand.
      if (isTransientIdleDisconnect(err)) {
        console.warn('Idle SQL pool connection closed; pool will reconnect on next query.');
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      console.error(`Unexpected error on idle SQL pool client: ${message}`);
    });
  }
  return global._postgresPool;
};

const pool = createPool();
export const db = drizzle(pool, { schema });
