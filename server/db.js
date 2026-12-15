import pg from 'pg';

// Money is stored as whole rupees, so plain integers are exact.
const { PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE = 'tomato' } = process.env;
const connection = { host: PGHOST, port: PGPORT, user: PGUSER, password: PGPASSWORD };

export const pool = new pg.Pool({ ...connection, database: PGDATABASE });
pool.on('error', (err) => console.error('Idle database connection failed:', err.message));

export const query = (text, params) => pool.query(text, params);

/** Runs fn inside a transaction, rolling back if it throws. */
export async function transaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Creates the app's database on first run. Never drops or alters an existing one. */
export async function ensureDatabase() {
  const admin = new pg.Client({ ...connection, database: 'postgres' });
  await admin.connect();
  try {
    const { rowCount } = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [PGDATABASE]);
    if (!rowCount) {
      await admin.query(`CREATE DATABASE ${admin.escapeIdentifier(PGDATABASE)}`);
      console.log(`Created database "${PGDATABASE}"`);
    }
  } finally {
    await admin.end();
  }
}
