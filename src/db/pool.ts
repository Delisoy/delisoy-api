import { Pool, type PoolClient } from 'pg';

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
  connectionTimeoutMillis: 5000,
  idleTimeoutMillis: 30000,
  statement_timeout: 15000,
});

pool.on('error', () =>
  console.error('Unexpected idle database connection error.'),
);

export function validateDatabaseConfig() {
  const raw = process.env.DATABASE_URL;
  if (!raw)
    throw new Error('DATABASE_URL is required. Configure local environment.');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Invalid DATABASE_URL.');
  }
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !url.hostname ||
    url.pathname.length < 2
  )
    throw new Error(
      'DATABASE_URL must specify a PostgreSQL host and database.',
    );
}

export async function transaction<T>(
  work: (client: PoolClient) => Promise<T>,
  isolation: 'REPEATABLE READ' | 'READ COMMITTED' = 'REPEATABLE READ',
): Promise<T> {
  const client = await pool.connect();
  let failed = false;
  try {
    await client.query(`BEGIN ISOLATION LEVEL ${isolation}`);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      failed = true;
    }
    throw error;
  } finally {
    client.release(failed);
  }
}
