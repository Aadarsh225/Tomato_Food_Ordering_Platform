import { rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { after } from 'node:test';
import pg from 'pg';

// Importing this file starts the app on a throwaway database, dropped afterwards.
// Set before importing the app, which reads it on load.
const database = `tomato_autotest_${process.pid}`;
process.env.PGDATABASE = database;
const uploads = `${tmpdir()}/${database}`;
process.env.UPLOAD_DIR = uploads;
// Tests never call the outside routing service.
process.env.ROUTING_URL = '';
// Nor a late night fee, so bills are the same at any hour.
process.env.LATE_NIGHT_FEE = '0';
process.env.PEAK_PAY = '0';
// Agents can work without uploading papers, except in the tests about papers.
process.env.AGENT_DOCUMENTS_OPTIONAL = '1';
// Nor the payment, email and SMS services, even when .env has real keys for them.
process.env.RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_SECRET = process.env.EMAIL_USER = process.env.EMAIL_PASSWORD = process.env.MSG91_AUTH_KEY = process.env.MSG91_ALERT_TEMPLATE_ID = '';
process.env.ADMIN_EMAIL = 'admin@example.com';
process.env.ADMIN_PASSWORD = 'admin-test-password';
const { createApp, prepareDatabase } = await import('./app.js');
const { startLive } = await import('./live.js');
export const { pool } = await import('./db.js');

// If another import opened the connection first, it points at the real database. Stop before any test can touch it.
if (pool.options.database !== database) {
  throw new Error(`Tests must not run on "${pool.options.database}". Import test-app.js before any other server file.`);
}

// Ready before any importing file runs, including its own before() hooks.
await prepareDatabase();
export const server = createServer(createApp());
const io = startLive(server);
server.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));

after(async () => {
  await io.close();
  await pool.end();
  const client = new pg.Client({ database: 'postgres' });
  await client.connect();
  await client.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
  await client.end();
  rmSync(uploads, { recursive: true, force: true });
  rmSync(`${uploads}-documents`, { recursive: true, force: true });
});

/** A browser-like client that remembers its session cookie. */
export function browser() {
  let cookie = '';
  return async (method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', cookie },
      body: body && JSON.stringify(body),
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    const isJson = res.headers.get('content-type')?.includes('json');
    return { status: res.status, setCookie, headers: res.headers, data: res.status === 204 ? null : isJson ? await res.json() : await res.text() };
  };
}
