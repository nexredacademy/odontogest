import type { Pool, PoolClient } from 'pg';

export async function withTx<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // la conexión ya pudo haberse cerrado
    }
    throw err;
  } finally {
    client.release();
  }
}
