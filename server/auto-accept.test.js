import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { autoAcceptOrders } from './dispatch.js';

const admin = browser(), kitchen = browser(), staff = browser(), customer = browser();
const owner = { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' };
let restaurantId, customerId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  customerId = (await customer('POST', '/auth/signup', { name: 'Riya Das', email: 'riya@example.com', phone: '9876543210', password: 'password1', role: 'customer' })).data.id;
  restaurantId = (await customer('GET', '/restaurants?q=forno')).data[0].id;
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, owner);
  await kitchen('POST', '/auth/login', owner);
  const cook = { name: 'Cook', email: 'cook@example.com', phone: '9876543213', password: 'password1' };
  await kitchen('POST', '/kitchen/staff', cook);
  await staff('POST', '/auth/login', cook);
});

async function order(restaurant, startsAt = null) {
  const { rows: [{ id }] } = await pool.query(
    `INSERT INTO orders (customer_id, restaurant_id, address, area, lat, lng, payment_method, subtotal, delivery_fee, tax, total, delivery_code, request_id, status, starts_at)
     VALUES ($1, $2, '12 Temple Road', 'Patia', 20.35, 85.82, 'cod', 300, 35, 0, 335, '1234', $3, 'placed', $4) RETURNING id`,
    [customerId, restaurant, randomBytes(16).toString('hex'), startsAt],
  );
  await pool.query("INSERT INTO order_events (order_id, status, message) VALUES ($1, 'placed', 'Order placed')", [id]);
  return id;
}
const stateOf = async (id) => (await pool.query("SELECT status, round(extract(epoch FROM ready_by - now()) / 60)::int AS minutes FROM orders WHERE id = $1", [id])).rows[0];

test('only the owner turns auto-accept on, from 5 to 90 minutes', async () => {
  for (const minutes of [4, 91, 20.5, '20', undefined]) assert.equal((await kitchen('PUT', '/kitchen/auto-accept', { minutes })).status, 400, String(minutes));
  assert.equal((await staff('PUT', '/kitchen/auto-accept', { minutes: 20 })).status, 403);
  assert.equal((await kitchen('PUT', '/kitchen/auto-accept', { minutes: 20 })).status, 204);
  assert.equal((await kitchen('GET', '/kitchen/menu')).data.auto_accept_minutes, 20);
});

test('due orders are accepted at once; booked ones wait, and other restaurants are left alone', async () => {
  const now = await order(restaurantId);
  const later = await order(restaurantId, new Date(Date.now() + 3600_000));
  const elsewhere = await order(restaurantId === 1 ? 2 : 1);
  await autoAcceptOrders();
  assert.deepEqual(await stateOf(now), { status: 'preparing', minutes: 20 });
  assert.equal((await stateOf(later)).status, 'placed', 'booked for later');
  assert.equal((await stateOf(elsewhere)).status, 'placed', 'that restaurant accepts its own orders');
  const { rows } = await pool.query('SELECT status FROM order_events WHERE order_id = $1 ORDER BY id', [now]);
  assert.deepEqual(rows.map((r) => r.status), ['placed', 'confirmed', 'preparing']);

  assert.equal((await kitchen('PUT', '/kitchen/auto-accept', { minutes: null })).status, 204);
  await pool.query("UPDATE orders SET starts_at = now() WHERE id = $1", [later]);
  await autoAcceptOrders();
  assert.equal((await stateOf(later)).status, 'placed', 'turned off');
});
