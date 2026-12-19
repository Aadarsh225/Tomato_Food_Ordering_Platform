import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), customer = browser(), stranger = browser(), imran = browser(), family = browser();
const person = { name: 'Test Person', phone: '9876543210', password: 'password1' };
const door = { lat: 20.35512, lng: 85.82049 };
let cart;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  for (const [name, call, role] of [['sharer', customer, 'customer'], ['nosy', stranger, 'customer'], ['rider', imran, 'agent']]) {
    const res = await call('POST', '/auth/signup', { ...person, email: `${name}@example.com`, role, vehicle: 'Scooter' });
    if (role !== 'agent') continue;
    await admin('PATCH', `/admin/agents/${res.data.id}`, { status: 'active' });
    await call('PUT', '/agent/online', { online: true });
  }
  const address = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', ...door })).data;
  const [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  const { menu } = (await customer('GET', `/restaurants/${restaurantId}`)).data;
  cart = { restaurantId, items: [{ id: menu[0].id, quantity: 1 }], addressId: address.id, total: 384, paymentMethod: 'cod' };
});

async function onItsWay() {
  const { data: { id } } = await customer('POST', '/orders', { ...cart, requestId: randomBytes(16).toString('hex') });
  for (const status of ['confirmed', 'preparing', 'ready']) await admin('POST', `/admin/orders/${id}/status`, { status });
  assert.equal((await imran('POST', `/agent/orders/${id}/accept`)).status, 204);
  return id;
}

test('anyone with the link follows the order, without names, phones or the address', async () => {
  const id = await onItsWay();
  assert.equal((await stranger('POST', `/orders/${id}/share`)).status, 404);
  const { token } = (await customer('POST', `/orders/${id}/share`)).data;
  assert.match(token, /^[\w-]{24}$/);
  assert.equal((await customer('POST', `/orders/${id}/share`)).data.token, token, 'the same link again');

  // A road that ends at the door: the last stretch is left off the shared map.
  await pool.query('UPDATE orders SET route = $1 WHERE id = $2', [JSON.stringify([[20.30, 85.83], [20.33, 85.825], [20.354, 85.8205], [door.lat, door.lng]]), id]);
  await imran('PUT', `/agent/orders/${id}/location`, { lat: 20.33, lng: 85.825 });
  const res = await family('GET', `/track/${token}`);
  assert.equal(res.status, 200);
  const shared = res.data;
  assert.equal(shared.status, 'ready');
  assert.equal(shared.restaurant_name, 'Forno Rosso');
  assert.ok(shared.events.length >= 4);
  assert.deepEqual(shared.tracking.home, { lat: 20.355, lng: 85.82 });
  assert.deepEqual(shared.tracking.route, [[20.30, 85.83], [20.33, 85.825]]);
  assert.deepEqual([shared.tracking.agent.lat, shared.almost_there], [20.33, false]);
  const text = JSON.stringify(shared);
  for (const secret of ['Temple', 'Test Person', '9876543210', 'delivery_code', '"id"', String(door.lat)]) assert.ok(!text.includes(secret), secret);

  // Near the door, the agent is hidden too.
  await imran('PUT', `/agent/orders/${id}/location`, { lat: 20.354, lng: 85.8205 });
  const near = (await family('GET', `/track/${token}`)).data;
  assert.deepEqual([near.tracking.agent, near.almost_there], [null, true]);

  await pool.query(`UPDATE orders SET status = 'delivered' WHERE id = $1`, [id]);
  const ended = await family('GET', `/track/${token}`);
  assert.equal(ended.status, 410);
  assert.match(ended.data.error, /delivered/);
  assert.equal((await customer('POST', `/orders/${id}/share`)).status, 404, 'a delivered order cannot be shared');
  assert.equal((await family('GET', '/track/not-a-real-link')).status, 410);
});

test('a cancelled order stops its link', async () => {
  const id = await onItsWay();
  const { token } = (await customer('POST', `/orders/${id}/share`)).data;
  await admin('POST', `/admin/orders/${id}/cancel`, { reason: 'Test finished' });
  const res = await family('GET', `/track/${token}`);
  assert.deepEqual([res.status, res.data.error], [410, 'This tracking link has ended.']);
});
