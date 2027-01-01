import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const customer = browser(), agent = browser();
const me = { name: 'Riya Das', email: 'riya@example.com', phone: '9876543210', password: 'password1' };
let restaurantId, orderId, cart;

before(async () => {
  await customer('POST', '/auth/signup', { ...me, role: 'customer' });
  await agent('POST', '/auth/signup', { ...me, name: 'Imran', email: 'imran@example.com', role: 'agent', vehicle: 'Scooter' });
  const address = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data;
  [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  await customer('PUT', `/favourites/${restaurantId}`);
  const dish = (await customer('GET', `/restaurants/${restaurantId}`)).data.menu.find((d) => d.name === 'Penne Arrabbiata');
  cart = { restaurantId, addressId: address.id, items: [{ id: dish.id, quantity: 1 }], instructions: ['no_bell'] };
  const { total } = (await customer('POST', '/orders/quote', cart)).data;
  ({ id: orderId } = (await customer('POST', '/orders', { ...cart, total, note: 'Gate 2', paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') })).data);
});

test('a customer downloads everything Tomato keeps about them', async () => {
  const { status, headers, data } = await customer('GET', '/account/data');
  assert.equal(status, 200);
  assert.match(headers.get('content-disposition'), /attachment; filename="my-tomato-data.json"/);
  assert.deepEqual([data.profile.email, data.addresses[0].line, data.favourites[0].restaurant], [me.email, '12 Temple Road', 'Forno Rosso']);
  assert.deepEqual([data.orders[0].id, data.orders[0].note, data.orders[0].items[0].dish], [orderId, 'Gate 2', 'Penne Arrabbiata']);
  assert.equal(data.profile.password_hash, undefined);
  assert.equal((await agent('GET', '/account/data')).status, 403);
  assert.equal((await browser()('GET', '/account/data')).status, 403);
});

test('a customer deletes their account: personal details go, orders stay without them', async () => {
  assert.equal((await agent('POST', '/auth/delete-account', { password: me.password })).status, 403);
  assert.equal((await customer('POST', '/auth/delete-account', { password: 'wrong-password' })).status, 400);
  const busy = await customer('POST', '/auth/delete-account', { password: me.password });
  assert.deepEqual([busy.status, busy.data.error], [409, 'You have an order on the way. You can delete your account once it is delivered or cancelled.']);
  await customer('POST', `/orders/${orderId}/cancel`);

  assert.equal((await customer('PUT', '/account/budget', { budget: 3000 })).status, 200);
  const done = await customer('POST', '/auth/delete-account', { password: me.password });
  assert.equal(done.status, 204);
  assert.equal(await customer('GET', '/auth/me').then((r) => r.data), null, 'logged out');
  assert.equal((await browser()('POST', '/auth/login', { email: me.email, password: me.password })).status, 401);
  assert.equal((await browser()('POST', '/auth/signup', { ...me, role: 'customer' })).status, 201, 'the email can be used again');

  const { rows: [user] } = await pool.query("SELECT name, email, phone, status, monthly_budget, deleted_at IS NOT NULL AS deleted FROM users WHERE email LIKE 'deleted-%'");
  assert.deepEqual([user.name, user.phone, user.status, user.monthly_budget, user.deleted], ['Deleted user', '', 'blocked', null, true]);
  assert.match(user.email, /^deleted-\d+@deleted\.invalid$/);
  const { rows: [order] } = await pool.query('SELECT address, note, instructions, lat, total FROM orders WHERE id = $1', [orderId]);
  assert.deepEqual([order.address, order.note, order.instructions, order.lat], ['Removed', '', [], null]);
  assert.ok(order.total > 0, 'the bill stays');
  const { rows: [left] } = await pool.query(`SELECT (SELECT count(*)::int FROM addresses) AS addresses, (SELECT count(*)::int FROM favourites) AS favourites,
    (SELECT count(*)::int FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.deleted_at IS NOT NULL) AS sessions`);
  assert.deepEqual(left, { addresses: 0, favourites: 0, sessions: 0 });
});
