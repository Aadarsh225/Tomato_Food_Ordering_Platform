import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { learnDeliveryTimes } from './learned-eta.js';

const customer = browser();
let restaurantId, customerId, dish, near, far;

before(async () => {
  await customer('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  ({ rows: [{ id: customerId }] } = await pool.query("SELECT id FROM users WHERE email = 'asha@example.com'"));
  [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  dish = (await customer('GET', `/restaurants/${restaurantId}`)).data.menu.find((d) => d.name === 'Penne Arrabbiata');
  // Forno Rosso is at 20.2903, 85.8462: one address round the corner, one about 7 km away.
  near = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Saheed Nagar', lat: 20.291, lng: 85.847 })).data;
  far = (await customer('POST', '/addresses', { label: 'Work', line: '4 Infocity', area: 'Patia', lat: 20.35, lng: 85.82 })).data;
});

/** A delivered order that the rider picked up the given minutes after it was placed. */
async function delivered(minutes, extra = '') {
  const { rows: [{ id }] } = await pool.query(
    `INSERT INTO orders (customer_id, restaurant_id, address, area, payment_method, subtotal, delivery_fee, tax, total, delivery_code, request_id, status, delivered_at ${extra ? `, ${extra.split('=')[0]}` : ''})
     VALUES ($1, $2, 'x', 'Patia', 'cod', 300, 35, 0, 335, '1234', $3, 'delivered', now() ${extra ? `, ${extra.split('=')[1]}` : ''}) RETURNING id`,
    [customerId, restaurantId, randomBytes(16).toString('hex')],
  );
  await pool.query(
    `INSERT INTO order_events (order_id, status, message, created_at) VALUES
     ($1, 'placed', 'Placed', now() - make_interval(mins => $2 + 15)), ($1, 'picked_up', 'On the way', now() - interval '15 minutes')`,
    [id, minutes],
  );
}
const shown = async () => (await customer('GET', `/restaurants/${restaurantId}`)).data;
const quote = async (address) => (await customer('POST', '/orders/quote', { restaurantId, items: [{ id: dish.id, quantity: 1 }], addressId: address.id })).data;

test('with fewer than 5 delivered orders, the time the restaurant set is shown', async () => {
  for (const m of [35, 37, 33, 40]) await delivered(m);
  await delivered(5, 'pickup=TRUE');
  await delivered(5, "scheduled_for=now() + interval '1 hour'");
  await learnDeliveryTimes();
  const r = await shown();
  assert.deepEqual([r.eta_minutes, r.kitchen_minutes, r.set_eta, r.learned_from], [30, 18, 30, null], 'the set 30 min holds a typical 12 min ride');
});

test('from 5 orders it learns the kitchen time, and each customer sees it plus their own ride', async () => {
  await delivered(90); // one slow order does not move the middle
  await learnDeliveryTimes();
  const r = await shown();
  assert.deepEqual([r.kitchen_minutes, r.eta_minutes, r.set_eta, r.learned_from], [37, 49, 30, 5], 'without an address, a typical 3 km ride');
  assert.equal((await customer('GET', '/restaurants')).data.find((x) => x.id === restaurantId).eta_minutes, 49);

  const close = await quote(near);
  const away = await quote(far);
  assert.equal(close.restaurant.eta_minutes, 37 + Math.round(close.distance_km * 3.9));
  assert.equal(away.restaurant.eta_minutes, 37 + Math.round(away.distance_km * 3.9));
  assert.ok(away.restaurant.eta_minutes - close.restaurant.eta_minutes >= 20, 'the far address waits longer');

  const { id } = (await customer('POST', '/orders', { restaurantId, items: [{ id: dish.id, quantity: 1 }], addressId: far.id, total: away.total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') })).data;
  const order = (await customer('GET', `/orders/${id}`)).data;
  assert.ok(Math.abs((Date.parse(order.promised_by) - Date.parse(order.created_at)) / 60_000 - away.restaurant.eta_minutes) < 1, 'the on-time promise uses the far time');
  assert.equal(order.eta_minutes, away.restaurant.eta_minutes, 'and so does the order page');

  await pool.query("UPDATE restaurants SET busy_minutes = 10, busy_until = now() + interval '1 hour' WHERE id = $1", [restaurantId]);
  assert.equal((await quote(near)).restaurant.eta_minutes, close.restaurant.eta_minutes + 10, 'busy mode adds on top');
  await pool.query('UPDATE restaurants SET busy_minutes = 0, busy_until = NULL WHERE id = $1', [restaurantId]);
});

test('it follows the last 20 orders, so a kitchen that speeds up shows a shorter time', async () => {
  for (let i = 0; i < 20; i++) await delivered(14);
  await learnDeliveryTimes();
  assert.deepEqual([(await shown()).kitchen_minutes, (await shown()).learned_from], [14, 20]);
  await pool.query("UPDATE orders SET delivered_at = now() - interval '31 days' WHERE restaurant_id = $1", [restaurantId]);
  await learnDeliveryTimes();
  assert.deepEqual([(await shown()).kitchen_minutes, (await shown()).learned_from], [18, null], 'old orders are forgotten');
});
