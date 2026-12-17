import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser, pool, server } from './test-app.js';

const admin = browser();
const customer = browser();
const agent = browser();
const person = { name: 'Test Person', phone: '9876543210', password: 'password1' };
const url = (path) => `http://127.0.0.1:${server.address().port}${path}`;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { ...person, email: 'customer@example.com', role: 'customer' });
  await agent('POST', '/auth/signup', { ...person, email: 'agent@example.com', role: 'agent', vehicle: 'Scooter' });
});

test('every protected route refuses visitors and other roles', async () => {
  const routes = {
    admin: ['/admin/orders', '/admin/agents', '/admin/customers', '/admin/coupons', '/admin/dashboard'],
    customer: ['/orders', '/orders/1', '/orders/1/again', '/addresses', '/favourites'],
    agent: ['/agent'],
    restaurant: ['/kitchen', '/kitchen/menu', '/kitchen/history'],
  };
  const people = { admin, customer, agent };
  for (const [owner, paths] of Object.entries(routes)) {
    for (const path of paths) {
      assert.equal((await browser()('GET', path)).status, 401, `visitor ${path}`);
      for (const [role, call] of Object.entries(people)) {
        if (role !== owner) assert.equal((await call('GET', path)).status, 403, `${role} ${path}`);
      }
    }
  }
});

test('malformed input is refused, never a server error', async () => {
  const requestId = 'a'.repeat(32);
  const items = [{ id: 1, quantity: 1 }];
  const requests = [
    [customer, 'POST', '/addresses', { label: 'Home', line: 'Flat 1\u0000 Road', area: 'Patia', lat: 20.355, lng: 85.82 }],
    [customer, 'POST', '/orders', { requestId: [requestId], addressId: 1, paymentMethod: 'cod', items, restaurantId: 1 }],
    [customer, 'POST', '/orders', { requestId, addressId: [1], paymentMethod: 'cod', items, restaurantId: 1 }],
    [customer, 'POST', '/orders/quote', { restaurantId: [2], items }],
    [customer, 'POST', '/orders/quote', { restaurantId: 2, items: [{ id: ['6'], quantity: 1 }] }],
    [customer, 'POST', '/orders/quote', { restaurantId: 2, items: [null] }],
    [browser(), 'POST', '/auth/login', { email: { $ne: 1 }, password: ['x'] }],
    [browser(), 'POST', '/auth/login', { email: 'a\u0000@example.com', password: 'x' }],
    [browser(), 'GET', '/restaurants?q=%00'],
    [browser(), 'GET', '/restaurants/%E0%A4%A'],
    [admin, 'GET', '/admin/orders?status=nope'],
    [admin, 'POST', '/admin/orders/1/offer', { agentId: [1] }],
    [admin, 'PATCH', '/admin/coupons/%00', { is_active: true }],
    [admin, 'PATCH', '/admin/agents/1'],
  ];
  for (const [call, method, path, body] of requests) {
    const { status } = await call(method, path, body);
    assert.ok(status >= 400 && status < 500, `${method} ${path} ${JSON.stringify(body)} gave ${status}`);
  }
});

test('broken JSON gets a plain message without internal details', async () => {
  const res = await fetch(url('/api/auth/login'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"email":' });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'That request could not be understood.');
});

test('responses carry protective headers', async () => {
  const { headers } = await fetch(url('/api/restaurants'));
  assert.equal(headers.get('x-content-type-options'), 'nosniff');
  assert.equal(headers.get('x-frame-options'), 'DENY');
  assert.match(headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(headers.get('x-powered-by'), null);
});

test('one network guessing passwords for many accounts is limited', async () => {
  let status;
  for (let i = 0; i < 60 && status !== 429; i++) {
    ({ status } = await browser()('POST', '/auth/login', { email: `nobody${i}@example.com`, password: 'wrong' }));
  }
  assert.equal(status, 429);
});

test('restarting after every restaurant was deleted does not crash or bring back samples', async () => {
  // The guard in test-app.js has already confirmed this is the temporary database.
  const { seedIfEmpty } = await import('./seed.js');
  await pool.query('DELETE FROM restaurants');
  await seedIfEmpty();
  assert.equal((await pool.query('SELECT 1 FROM restaurants')).rowCount, 0);
});
