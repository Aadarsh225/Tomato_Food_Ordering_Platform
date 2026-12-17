import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser();
const customer = browser();
const agentIds = [];
let cart;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  const person = { phone: '9876543210', password: 'password1' };
  await customer('POST', '/auth/signup', { ...person, name: 'Riya Das', email: 'riya@example.com', role: 'customer' });
  for (const name of ['Imran Khan', 'Sunita Rao']) {
    const { data } = await browser()('POST', '/auth/signup', { ...person, name, email: `${name[0]}@example.com`, role: 'agent', vehicle: 'Scooter' });
    agentIds.push(data.id);
  }
  await admin('PATCH', `/admin/agents/${agentIds[0]}`, { status: 'active' });
  const address = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data;
  const [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  const { menu } = (await customer('GET', `/restaurants/${restaurantId}`)).data;
  cart = { restaurantId, items: [{ id: menu[0].id, quantity: 1 }], addressId: address.id, total: 349 };
});

const placeOrder = async (paymentMethod = 'cod') =>
  (await customer('POST', '/orders', { ...cart, paymentMethod, requestId: randomBytes(16).toString('hex') })).data.id;
const move = async (id, status) => (await admin('POST', `/admin/orders/${id}/status`, { status })).status;
const offer = async (id, agentId) => (await admin('POST', `/admin/orders/${id}/offer`, { agentId })).status;
const find = async (id, status = 'active') => (await admin('GET', `/admin/orders?status=${status}`)).data.orders.find((o) => o.id === id);
const row = async (id) => (await pool.query('SELECT * FROM orders WHERE id = $1', [id])).rows[0];

test('customers cannot use admin order routes', async () => {
  const id = await placeOrder();
  assert.equal((await customer('GET', '/admin/orders')).status, 403);
  assert.equal((await customer('POST', `/admin/orders/${id}/status`, { status: 'confirmed' })).status, 403);
});

test('an order moves through the kitchen one step at a time', async () => {
  const id = await placeOrder();
  assert.equal((await find(id, 'placed')).customer_name, 'Riya Das');
  assert.equal(await move(id, 'ready'), 409);
  for (const status of ['confirmed', 'preparing', 'ready']) assert.equal(await move(id, status), 204);
  assert.equal(await move(id, 'ready'), 409);
  assert.equal(await move(id, 'delivered'), 400);
  assert.equal((await customer('GET', `/orders/${id}`)).data.status, 'ready');
  const { rows } = await pool.query('SELECT status FROM order_events WHERE order_id = $1 ORDER BY id', [id]);
  assert.deepEqual(rows.map((e) => e.status), ['placed', 'confirmed', 'preparing', 'ready']);
});

test('two confirmations at once take effect once', async () => {
  const id = await placeOrder();
  assert.deepEqual((await Promise.all([move(id, 'confirmed'), move(id, 'confirmed')])).sort(), [204, 409]);
});

test('cancelling needs a reason and refunds a paid order', async () => {
  const id = await placeOrder('online');
  await customer('POST', `/orders/${id}/payment/confirm`);
  assert.equal((await admin('POST', `/admin/orders/${id}/cancel`, { reason: ' ' })).status, 400);
  assert.equal((await admin('POST', `/admin/orders/${id}/cancel`, { reason: 'Kitchen closed early' })).status, 204);
  const { data } = await customer('GET', `/orders/${id}`);
  assert.deepEqual([data.status, data.payment_status, data.cancel_reason], ['cancelled', 'refunded', 'Kitchen closed early']);
  assert.equal((await admin('POST', `/admin/orders/${id}/cancel`, { reason: 'Again' })).status, 409);
  assert.equal(await move(id, 'confirmed'), 409);
});

test('only approved, free agents can be offered a confirmed order', async () => {
  const id = await placeOrder();
  const [imran, sunita] = agentIds;
  assert.equal(await offer(id, imran), 409, 'not confirmed yet');
  await move(id, 'confirmed');
  assert.equal(await offer(id, sunita), 409, 'not approved');
  assert.equal(await offer(id, undefined), 400);
  assert.equal(await offer(id, imran), 204);
  assert.equal((await find(id)).offered_name, 'Imran Khan');
  assert.equal(await offer(id, null), 204);
  assert.equal((await find(id)).offered_name, null);

  await pool.query('UPDATE orders SET agent_id = $1 WHERE id = $2', [imran, id]);
  const other = await placeOrder();
  await move(other, 'confirmed');
  assert.equal(await offer(other, imran), 409, 'already delivering');
  assert.equal((await admin('PATCH', `/admin/agents/${imran}`, { status: 'blocked' })).status, 409);
  assert.equal(await offer(id, null), 204);
  assert.equal((await row(id)).agent_id, null);
});

test('blocking an agent withdraws their open offers', async () => {
  const id = await placeOrder();
  await move(id, 'confirmed');
  await offer(id, agentIds[0]);
  assert.equal((await admin('PATCH', `/admin/agents/${agentIds[0]}`, { status: 'blocked' })).status, 200);
  assert.equal((await row(id)).offered_to, null);
});

test('unknown orders and filters are refused', async () => {
  assert.equal(await move(999999, 'confirmed'), 404);
  assert.equal(await move('abc', 'confirmed'), 404);
  assert.equal((await admin('GET', '/admin/orders?status=nope')).status, 400);
});
