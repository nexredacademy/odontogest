import './types.js';
import { Pool } from 'pg';
import { appConfig } from '../config.js';

export function createAppPool(database?: string): Pool {
  const pool = new Pool({
    ...appConfig(database),
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  pool.on('error', (err) => console.error('Error en el pool de PostgreSQL:', err.message));
  return pool;
}
