import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { Pool } from 'pg';

dotenv.config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)) });

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is required. Copy .env.example to .env and set a local password.');
}

const migrationsDirectory = fileURLToPath(new URL('../drizzle/migrations/', import.meta.url));
const pool = new Pool({ connectionString });
const advisoryLockId = '741902630184';

async function migrate(): Promise<void> {
  const client = await pool.connect();
  let lockAcquired = false;

  try {
    await client.query('CREATE TABLE IF NOT EXISTS edusphere_schema_migrations (name text PRIMARY KEY, checksum char(64) NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');
    await client.query('SELECT pg_advisory_lock($1::bigint)', [advisoryLockId]);
    lockAcquired = true;

    const migrationNames = (await readdir(migrationsDirectory))
      .filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name))
      .sort();

    if (migrationNames.length === 0) {
      throw new Error('No SQL migration files were found.');
    }

    for (const name of migrationNames) {
      const sql = await readFile(new URL('../drizzle/migrations/' + name, import.meta.url), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      const existing = await client.query<{ checksum: string }>(
        'SELECT checksum FROM edusphere_schema_migrations WHERE name = $1',
        [name],
      );

      if (existing.rowCount) {
        if (existing.rows[0].checksum !== checksum) {
          throw new Error('Applied migration was modified: ' + name + '. Create a new migration instead.');
        }
        console.log('Already applied: ' + name);
        continue;
      }

      console.log('Applying: ' + name);
      await client.query('BEGIN');
      try {
        // Each reviewed migration is a trusted, version-controlled SQL file.
        await client.query(sql);
        await client.query(
          'INSERT INTO edusphere_schema_migrations (name, checksum) VALUES ($1, $2)',
          [name, checksum],
        );
        await client.query('COMMIT');
        console.log('Applied: ' + name);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
  } finally {
    if (lockAcquired) {
      await client.query('SELECT pg_advisory_unlock($1::bigint)', [advisoryLockId]);
    }
    client.release();
    await pool.end();
  }
}

migrate().catch((error: unknown) => {
  console.error('Database migration failed:', error);
  process.exitCode = 1;
});
