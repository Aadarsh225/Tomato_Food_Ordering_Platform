import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { learnDeliveryTimes } from './learned-eta.js';

const customer = browser();
let restaurantId, customerId, dish, address;

before(async () => {
  await customer('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  ({ rows: [{ id: customerId }] } = await pool.query("SELECT id FROM users WHERE email = 'asha@example.com'"));
  [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  dish = (await customer('GET', `/restaurants/${restaurantId}`)).data.menu.find((d) => d.name === 'Penne Arrabbiata');
  address = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data;
});

/** A delivered order that took the given minutes from being placed to the door. */
async function delivered(minutes, extra = '') {
  const { rows: [{ id }] } = await pool.query(
    `INSERT INTO orders (customer_id, restaurant_id, address, area, payment_method, subtotal, delivery_fee, tax, total, delivery_code, request_id, status, delivered_at ${extra ? `, ${extra.split('=')[0]}` : ''})
     VALUES ($1, $2, 'x', 'Patia', 'cod', 300, 35, 0, 335, '1234', $3, 'delivered', now() ${extra ? `, ${extra.split('=')[1]}` : ''}) RETURNING id`,
    [customerId, restaurantId, randomBytes(16).toString('hex')],
  );
  await pool.query("INSERT INTO order_events (order_id, status, message, created_at) VALUES ($1, 'placed', 'Placed', now() - make_interval(mins => $2))", [id, minutes]);
}
const shown = async () => (await customer('GET', `/restaurants/${restaurantId}`)).data;

test('with fewer than 5 delivered orders, the time the restaurant set is shown', async () => {
  for (const m of [50, 52, 48, 55]) await delivered(m);
  await delivered(5, 'pickup=TRUE');
  await delivered(5, "scheduled_for=now() + interval '1 hour'");
  await learnDeliveryTimes();
  const r = await shown();
  assert.deepEqual([r.eta_minutes, r.set_eta, r.learned_from], [30, 30, null]);
});

test('from 5 orders it shows the middle time, rounded to 5 minutes, everywhere the time is used', async () => {
  await delivered(90); // one slow order does not move the middle
  await learnDeliveryTimes();
  const r = await shown();
  assert.deepEqual([r.eta_minutes, r.set_eta, r.learned_from], [50, 30, 5]);
  assert.equal((await customer('GET', '/restaurants')).data.find((x) => x.id === restaurantId).eta_minutes, 50);

  const cart = { restaurantId, items: [{ id: dish.id, quantity: 1 }], addressId: address.id };
  assert.equal((await customer('POST', '/orders/quote', cart)).data.restaurant.eta_minutes, 50);
  const { total } = (await customer('POST', '/orders/quote', cart)).data;
  const { id } = (await customer('POST', '/orders', { ...cart, total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') })).data;
  const order = (await customer('GET', `/orders/${id}`)).data;
  assert.ok(Math.abs((Date.parse(order.promised_by) - Date.parse(order.created_at)) / 60_000 - 50) < 1, 'the on-time promise uses it');

  await pool.query("UPDATE restaurants SET busy_minutes = 10, busy_until = now() + interval '1 hour' WHERE id = $1", [restaurantId]);
  assert.equal((await shown()).eta_minutes, 60, 'busy mode adds on top');
  await pool.query('UPDATE restaurants SET busy_minutes = 0, busy_until = NULL WHERE id = $1', [restaurantId]);
});

test('it follows the last 20 orders, so a kitchen that speeds up shows a shorter time', async () => {
  for (let i = 0; i < 20; i++) await delivered(24);
  await learnDeliveryTimes();
  assert.deepEqual([(await shown()).eta_minutes, (await shown()).learned_from], [25, 20]);
  await pool.query("UPDATE orders SET delivered_at = now() - interval '31 days' WHERE restaurant_id = $1", [restaurantId]);
  await learnDeliveryTimes();
  assert.deepEqual([(await shown()).eta_minutes, (await shown()).learned_from], [30, null], 'old orders are forgotten');
});
