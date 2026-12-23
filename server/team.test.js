import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), support = browser(), customer = browser();
const priya = { name: 'Priya Nair', email: 'priya@example.com', phone: '9876543213', password: 'first-pass-1' };
let customerId, agentId, priyaId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  ({ id: customerId } = (await customer('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' })).data);
  ({ id: agentId } = (await browser()('POST', '/auth/signup', { name: 'Imran', email: 'imran@example.com', phone: '9876543212', password: 'password1', role: 'agent', vehicle: 'Scooter' })).data);
});

test('an admin adds support staff, who reach only orders, help requests and customers', async () => {
  assert.equal((await admin('POST', '/admin/team', { ...priya, phone: '123' })).status, 400);
  const added = await admin('POST', '/admin/team', priya);
  assert.equal(added.status, 201);
  priyaId = added.data.id;
  assert.equal((await admin('POST', '/admin/team', priya)).status, 409, 'same email');
  assert.deepEqual((await admin('GET', '/admin/team')).data.map((p) => [p.name, p.status]), [['Priya Nair', 'active']]);

  const me = (await support('POST', '/auth/login', { email: priya.email, password: priya.password })).data;
  assert.equal(me.role, 'support');
  for (const path of ['/admin/orders', '/admin/support', '/admin/customers', '/admin/agents']) assert.equal((await support('GET', path)).status, 200, path);
  for (const path of ['/admin/payouts', '/admin/team', '/admin/activity', '/admin/dashboard', '/admin/coupons', '/admin/restaurants', '/admin/reports/orders?from=2026-12-01&to=2026-12-01']) {
    assert.equal((await support('GET', path)).status, 403, path);
  }
  assert.equal((await support('PATCH', `/admin/agents/${agentId}`, { status: 'active' })).status, 403, 'cannot approve agents');
  assert.equal((await support('POST', '/admin/team', { ...priya, email: 'x@example.com' })).status, 403, 'cannot add staff');
  assert.equal((await customer('GET', '/admin/orders')).status, 403);

  assert.equal((await support('PATCH', `/admin/customers/${customerId}`, { status: 'blocked' })).status, 204);
  let entry;
  for (let i = 0; i < 50 && !entry; i++) {
    entry = (await admin('GET', '/admin/activity')).data.find((e) => e.path.startsWith('/customers'));
    if (!entry) await new Promise((done) => setTimeout(done, 20));
  }
  assert.deepEqual([entry.admin_name, entry.path], ['Priya Nair', `/customers/${customerId}`], 'their changes are logged under their name');
});

test('staff set their own mobile number, and a blocked support person is logged out', async () => {
  assert.equal((await support('PUT', '/auth/phone', { phone: '12345' })).status, 400);
  assert.equal((await support('PUT', '/auth/phone', { phone: '9123456780' })).status, 204);
  assert.equal((await support('GET', '/auth/me')).data.phone, '9123456780');
  assert.equal((await admin('PUT', '/auth/phone', { phone: '9123456781' })).status, 204);
  assert.equal((await browser()('PUT', '/auth/phone', { phone: '9123456781' })).status, 403);

  assert.equal((await admin('PATCH', `/admin/team/${customerId}`, { status: 'blocked' })).status, 404, 'only support accounts');
  assert.equal((await admin('PATCH', `/admin/team/${priyaId}`, { status: 'blocked' })).status, 204);
  assert.equal((await support('GET', '/admin/orders')).status, 401);
  assert.equal((await browser()('POST', '/auth/login', { email: priya.email, password: priya.password })).status, 403);
  assert.equal((await pool.query('SELECT count(*)::int FROM sessions WHERE user_id = $1', [priyaId])).rows[0].count, 0);
});
