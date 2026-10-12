import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pool, transaction, validateDatabaseConfig } from './pool';

export async function migrate() {
  validateDatabaseConfig();
  const directory = join(process.cwd(), 'src/db/migrations');
  const files = (await readdir(directory))
    .filter((name) => /^\d+.*\.sql$/.test(name))
    .sort();
  await transaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(742019001)');
    await client.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
    );
    for (const name of files) {
      const exists = await client.query(
        'SELECT 1 FROM schema_migrations WHERE name = $1',
        [name],
      );
      if (exists.rowCount) continue;
      await client.query(await readFile(join(directory, name), 'utf8'));
      await client.query('INSERT INTO schema_migrations(name) VALUES ($1)', [
        name,
      ]);
      console.log(`Applied ${name}`);
    }
  });
}

if (require.main === module) {
  void migrate()
    .catch(() => {
      console.error(
        'Migration failed; transaction rolled back. Check database privileges and SQL.',
      );
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
