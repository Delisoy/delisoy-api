import { pool, validateDatabaseConfig } from './pool';

async function main() {
  try {
    validateDatabaseConfig();
    await pool.query('SELECT 1');
    console.log('PostgreSQL connection OK.');
  } catch {
    console.error(
      'PostgreSQL connection failed. Check DATABASE_URL, credentials and server.',
    );
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
void main();
