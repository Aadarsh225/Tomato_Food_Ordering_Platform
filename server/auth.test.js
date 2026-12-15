import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import pg from 'pg';

// A throwaway database, dropped afterwards. Set before importing the app, which reads it on load.
const database = `tomato_autotest_${process.pid}`;
process.env.PGDATABASE = database;
process.env.ADMIN_EMAIL = 'admin@example.com';
process.env.ADMIN_PASSWORD = 'admin-test-password';
const { createApp, prepareDatabase } = await import('./app.js');
const { pool } = await import('./db.js');

let server;
before(async () => {
  await prepareDatabase();
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
});
after(async () => {
  server?.close();
  await pool.end();
  const client = new pg.Client({ database: 'postgres' });
  await client.connect();
  await client.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
  await client.end();
});

/** A browser-like client that remembers its session cookie. */
function browser() {
  let cookie = '';
  return async (method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', cookie },
      body: body && JSON.stringify(body),
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    return { status: res.status, setCookie, data: res.status === 204 ? null : await res.json() };
  };
}

const person = (email, extra) => ({ name: 'Test Person', email, phone: '9876543210', password: 'password1', role: 'customer', ...extra });
const adminLogin = { email: 'admin@example.com', password: 'admin-test-password' };

test('a customer can sign up, log out and log in again', async () => {
  const call = browser();
  const signup = await call('POST', '/auth/signup', person('Asha@Example.com'));
  assert.equal(signup.status, 201);
  assert.equal(signup.data.role, 'customer');
  assert.equal(signup.data.password_hash, undefined);
  assert.match(signup.setCookie, /HttpOnly/);
  assert.equal((await call('GET', '/auth/me')).data.email, 'asha@example.com');

  assert.equal((await call('POST', '/auth/logout')).status, 204);
  assert.equal((await call('GET', '/auth/me')).data, null);
  assert.equal((await call('POST', '/auth/login', { email: 'ASHA@example.com', password: 'password1' })).status, 200);
});

test('logging out ends the session on the server', async () => {
  const { setCookie } = await browser()('POST', '/auth/signup', person('replay@example.com'));
  const base = `http://127.0.0.1:${server.address().port}/api/auth`;
  const headers = { cookie: setCookie.split(';')[0] };
  await fetch(`${base}/logout`, { method: 'POST', headers });
  assert.equal(await (await fetch(`${base}/me`, { headers })).json(), null);
});

test('sign-up rejects duplicates, bad details and admin accounts', async () => {
  await browser()('POST', '/auth/signup', person('dup@example.com'));
  assert.equal((await browser()('POST', '/auth/signup', person('DUP@example.com'))).status, 409);
  for (const bad of [{ role: 'admin' }, { phone: '123' }, { password: 'short' }, { email: 'nope' }, { name: '' }, { role: 'agent' }]) {
    assert.equal((await browser()('POST', '/auth/signup', person('bad@example.com', bad))).status, 400, JSON.stringify(bad));
  }
});

test('only an admin can use admin routes', async () => {
  assert.equal((await browser()('GET', '/admin/agents')).status, 401);
  const customer = browser();
  await customer('POST', '/auth/signup', person('curious@example.com'));
  assert.equal((await customer('GET', '/admin/agents')).status, 403);
  const agent = browser();
  const { data } = await agent('POST', '/auth/signup', person('selfapprove@example.com', { role: 'agent', vehicle: 'Scooter' }));
  assert.equal((await agent('PATCH', `/admin/agents/${data.id}`, { status: 'active' })).status, 403);
});

test('an agent waits for approval, and blocking ends their session', async () => {
  const agent = browser();
  const { data } = await agent('POST', '/auth/signup', person('rider@example.com', { role: 'agent', vehicle: 'Bicycle' }));
  assert.equal(data.status, 'pending');

  const admin = browser();
  assert.equal((await admin('POST', '/auth/login', adminLogin)).data.role, 'admin');
  assert.equal((await admin('PATCH', `/admin/agents/${data.id}`, { status: 'active' })).status, 200);
  assert.equal((await agent('GET', '/auth/me')).data.status, 'active');

  await admin('PATCH', `/admin/agents/${data.id}`, { status: 'blocked' });
  assert.equal((await agent('GET', '/auth/me')).data, null);
  assert.equal((await agent('POST', '/auth/login', { email: 'rider@example.com', password: 'password1' })).status, 403);
});

test('agent approval cannot change customers or admins', async () => {
  const { data: customer } = await browser()('POST', '/auth/signup', person('target@example.com'));
  const admin = browser();
  const { data: self } = await admin('POST', '/auth/login', adminLogin);
  for (const id of [customer.id, self.id, 'abc', 999999]) {
    assert.equal((await admin('PATCH', `/admin/agents/${id}`, { status: 'blocked' })).status, 404);
  }
});

test('repeated wrong passwords are limited', async () => {
  const call = browser();
  for (let i = 0; i < 10; i++) {
    assert.equal((await call('POST', '/auth/login', { email: 'guess@example.com', password: 'wrong' })).status, 401);
  }
  assert.equal((await call('POST', '/auth/login', { email: 'guess@example.com', password: 'wrong' })).status, 429);
});
