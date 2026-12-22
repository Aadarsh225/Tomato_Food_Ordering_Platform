import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { logDetails } from './admin-log.js';

const admin = browser(), customer = browser();
let agentId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  ({ id: agentId } = (await browser()('POST', '/auth/signup', { name: 'Imran', email: 'imran@example.com', phone: '9876543212', password: 'password1', role: 'agent', vehicle: 'Scooter' })).data);
});

const log = async () => {
  // Saved just after the reply, so wait for it.
  for (let i = 0; i < 50; i++) {
    const { rows } = await pool.query('SELECT method, path, details FROM admin_log ORDER BY id');
    if (rows.length >= 2) return rows;
    await new Promise((done) => setTimeout(done, 20));
  }
  return (await pool.query('SELECT method, path, details FROM admin_log ORDER BY id')).rows;
};

test('admin changes are kept with who made them, without passwords; reads and failed changes are not', async () => {
  await admin('GET', '/admin/agents');
  assert.equal((await admin('PATCH', `/admin/agents/${agentId}`, { status: 'nonsense' })).status, 400);
  assert.equal((await admin('PATCH', `/admin/agents/${agentId}`, { status: 'active' })).status, 200);
  const [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' });

  assert.deepEqual(await log(), [
    { method: 'PATCH', path: `/agents/${agentId}`, details: { status: 'active' } },
    { method: 'POST', path: `/restaurants/${restaurantId}/login`, details: { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: '(hidden)' } },
  ]);
  const shown = (await admin('GET', '/admin/activity')).data;
  assert.deepEqual(shown.map((e) => [e.admin_name, e.path]), [['Tomato Admin', `/restaurants/${restaurantId}/login`], ['Tomato Admin', `/agents/${agentId}`]]);
  assert.deepEqual((await admin('GET', '/admin/activity?q=agents')).data.map((e) => e.path), [`/agents/${agentId}`]);
  assert.deepEqual((await admin('GET', '/admin/activity?q=%25')).data, [], 'a % is searched for, not a wildcard');
  assert.equal((await customer('GET', '/admin/activity')).status, 403);
});

test('details leave out secrets in nested values, photos and very large bodies', () => {
  assert.deepEqual(logDetails({ user: { newPassword: 'x', name: 'A' }, apiSecret: 'y' }), { user: { newPassword: '(hidden)', name: 'A' }, apiSecret: '(hidden)' });
  assert.equal(logDetails(Buffer.from('photo')), null);
  assert.deepEqual(logDetails({ text: 'x'.repeat(3000) }), { note: 'Too large to keep' });
});
