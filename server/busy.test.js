import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), customer = browser(), kitchen = browser(), guest = browser();
const owner = { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' };
let restaurantId, eta, items, addressId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { name: 'Asha', phone: '9876543210', password: 'password1', email: 'c@example.com', role: 'customer' });
  addressId = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
  const forno = (await customer('GET', '/restaurants')).data.find((r) => r.name.startsWith('Forno'));
  [restaurantId, eta] = [forno.id, forno.eta_minutes];
  items = [{ id: (await customer('GET', `/restaurants/${restaurantId}`)).data.menu[0].id, quantity: 1 }];
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, owner);
  await kitchen('POST', '/auth/login', owner);
});

const forno = async () => (await customer('GET', '/restaurants')).data.find((r) => r.id === restaurantId);
async function place() {
  const { data: { total } } = await customer('POST', '/orders/quote', { restaurantId, items, addressId });
  return customer('POST', '/orders', { restaurantId, items, addressId, total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') });
}

test('a busy kitchen adds minutes to its delivery time for an hour', async () => {
  for (const minutes of [5, -10, '10', 30]) assert.equal((await kitchen('PUT', '/kitchen/busy', { minutes })).status, 400, String(minutes));
  assert.equal((await customer('PUT', '/kitchen/busy', { minutes: 10 })).status, 403);

  const quoted = async () => (await customer('POST', '/orders/quote', { restaurantId, items, addressId })).data.restaurant.eta_minutes;
  const usual = await quoted();
  assert.equal((await kitchen('PUT', '/kitchen/busy', { minutes: 20 })).status, 204);
  assert.equal((await forno()).eta_minutes, eta + 20);
  assert.equal(await quoted(), usual + 20);
  const { restaurant } = (await kitchen('GET', '/kitchen')).data;
  assert.equal(restaurant.busy_minutes, 20);
  assert.ok(new Date(restaurant.busy_until) - Date.now() > 55 * 60_000);

  await pool.query("UPDATE restaurants SET busy_until = now() - interval '1 second' WHERE id = $1", [restaurantId]);
  assert.equal((await forno()).eta_minutes, eta, 'back to normal after the hour');
  assert.equal((await kitchen('GET', '/kitchen')).data.restaurant.busy_minutes, 0);
  await kitchen('PUT', '/kitchen/busy', { minutes: 10 });
  assert.equal((await kitchen('PUT', '/kitchen/busy', { minutes: 0 })).status, 204);
  assert.equal((await forno()).eta_minutes, eta);
});

test('a paused kitchen takes no new orders for half an hour', async () => {
  assert.equal((await kitchen('PUT', '/kitchen/pause', { paused: 'yes' })).status, 400);
  assert.equal((await kitchen('PUT', '/kitchen/pause', { paused: true })).status, 204);
  const r = await forno();
  assert.equal(r.is_open, false);
  assert.equal(r.taking_orders, true, 'the restaurant is still open for bookings');
  assert.ok(Math.abs(new Date(r.paused_until) - Date.now() - 30 * 60_000) < 60_000);
  const refused = await place();
  assert.equal(refused.status, 409);
  assert.match(refused.data.error, /too busy/);

  await pool.query("UPDATE restaurants SET paused_until = now() - interval '1 second' WHERE id = $1", [restaurantId]);
  assert.deepEqual([(await forno()).is_open, (await forno()).paused_until], [true, null], 'open again after half an hour');
  await kitchen('PUT', '/kitchen/pause', { paused: true });
  assert.equal((await kitchen('PUT', '/kitchen/pause', { paused: false })).status, 204);
  assert.equal((await place()).status, 201);
});

test('the order bar lists only orders still on their way', async () => {
  assert.equal((await guest('GET', '/orders/active')).status, 401);
  await pool.query('DELETE FROM orders');
  const ids = [];
  for (let i = 0; i < 4; i++) ids.push((await place()).data.id);
  await pool.query("UPDATE orders SET status = 'delivered' WHERE id = $1", [ids[3]]);
  await pool.query("UPDATE orders SET status = 'cancelled' WHERE id = $1", [ids[2]]);
  const { data } = await customer('GET', '/orders/active');
  assert.deepEqual(data.map((o) => o.id), [ids[1], ids[0]]);
  assert.equal(data[0].restaurant_name, 'Forno Rosso');
});
