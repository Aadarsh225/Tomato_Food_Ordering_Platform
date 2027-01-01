import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), support = browser(), other = browser(), customer = browser();
let customerId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  for (const [who, name, phone] of [[support, 'Sara', '9876543220'], [other, 'Omkar', '9876543221']]) {
    await admin('POST', '/admin/team', { name, email: `${phone}@example.com`, phone, password: 'password1' });
    await who('POST', '/auth/login', { email: `${phone}@example.com`, password: 'password1' });
  }
  customerId = (await customer('POST', '/auth/signup', { name: 'Riya Das', email: 'riya@example.com', phone: '9876543210', password: 'password1', role: 'customer' })).data.id;
});

const notes = (who = admin) => who('GET', `/admin/customers/${customerId}/notes`);
const add = (text, who = support) => who('POST', `/admin/customers/${customerId}/notes`, { text });

test('admins and support keep private notes about a customer', async () => {
  assert.equal((await add('ok')).status, 400);
  assert.equal((await add('Prefers calls in Hindi')).status, 201);
  assert.equal((await add('Refund already given for a cold pizza', admin)).status, 201);
  assert.equal((await customer('GET', `/admin/customers/${customerId}/notes`)).status, 403, 'never the customer');
  assert.equal((await admin('GET', '/admin/customers/999999/notes')).status, 404);

  const list = (await notes(support)).data;
  assert.deepEqual(list.map((n) => [n.text, n.author]), [['Refund already given for a cold pizza', 'Tomato Admin'], ['Prefers calls in Hindi', 'Sara']], 'newest first, with who wrote it');
  assert.equal((await admin('GET', '/admin/customers?q=riya')).data[0].notes, 2);

  const [byAdmin, bySara] = list;
  assert.equal((await other('DELETE', `/admin/customers/${customerId}/notes/${bySara.id}`)).status, 404, 'not another support person');
  assert.equal((await support('DELETE', `/admin/customers/${customerId}/notes/${byAdmin.id}`)).status, 404, "not the admin's note");
  assert.equal((await support('DELETE', `/admin/customers/${customerId}/notes/${bySara.id}`)).status, 204, 'their own');
  assert.equal((await admin('DELETE', `/admin/customers/${customerId}/notes/${byAdmin.id}`)).status, 204);
});

test('notes go when the customer deletes their account', async () => {
  await add('Call before delivering');
  assert.equal((await customer('POST', '/auth/delete-account', { password: 'password1' })).status, 204);
  const { rows } = await pool.query('SELECT 1 FROM customer_notes WHERE customer_id = $1', [customerId]);
  assert.equal(rows.length, 0);
});
