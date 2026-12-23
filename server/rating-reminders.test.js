import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { remindToRate } from './reviews.js';

const customer = browser(), other = browser();
let cart, customerId;

before(async () => {
  customerId = (await customer('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' })).data.user?.id;
  await other('POST', '/auth/signup', { name: 'Ravi', email: 'ravi@example.com', phone: '9876543212', password: 'password1', role: 'customer' });
  customerId ??= (await pool.query("SELECT id FROM users WHERE email = 'asha@example.com'")).rows[0].id;
  const address = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data;
  const [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  const dish = (await customer('GET', `/restaurants/${restaurantId}`)).data.menu.find((d) => d.name === 'Penne Arrabbiata');
  cart = { restaurantId, items: [{ id: dish.id, quantity: 1 }], addressId: address.id };
});

/** An order delivered the given minutes ago. */
const delivered = async (minutesAgo) => {
  const { total } = (await customer('POST', '/orders/quote', cart)).data;
  const { id } = (await customer('POST', '/orders', { ...cart, total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') })).data;
  await pool.query("UPDATE orders SET status = 'delivered', delivered_at = now() - make_interval(mins => $2) WHERE id = $1", [id, minutesAgo]);
  return id;
};
const reminders = async () => (await pool.query("SELECT url FROM notifications WHERE user_id = $1 AND title LIKE 'How was your order%' ORDER BY id", [customerId])).rows.map((r) => r.url);
const waitFor = async (count) => {
  for (let i = 0; i < 50 && (await reminders()).length < count; i++) await new Promise((r) => setTimeout(r, 20));
  return reminders();
};

test('one reminder half an hour after delivery, only for unrated orders delivered today', async () => {
  const fresh = await delivered(10);
  const due = await delivered(31);
  const rated = await delivered(40);
  await delivered(2 * 24 * 60); // too old to remind about
  assert.equal((await customer('POST', `/orders/${rated}/review`, { rating: 5 })).status, 204);

  await remindToRate();
  assert.deepEqual(await waitFor(1), [`/orders/${due}`]);
  await remindToRate();
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(await reminders(), [`/orders/${due}`], 'only once');

  await pool.query("UPDATE orders SET delivered_at = now() - interval '31 minutes' WHERE id = $1", [fresh]);
  await remindToRate();
  assert.deepEqual(await waitFor(2), [`/orders/${due}`, `/orders/${fresh}`]);
});

test('the home page asks about the latest unrated order, and one tap rates it', async () => {
  const { rows: [latest] } = await pool.query("SELECT id FROM orders o WHERE customer_id = $1 AND status = 'delivered' AND NOT EXISTS (SELECT 1 FROM reviews v WHERE v.order_id = o.id) ORDER BY delivered_at DESC LIMIT 1", [customerId]);
  const asked = (await customer('GET', '/orders/to-rate')).data;
  assert.deepEqual(asked, { id: latest.id, restaurant_name: 'Forno Rosso' });
  assert.equal((await other('GET', '/orders/to-rate')).data, null, 'nothing for someone with no orders');
  assert.equal((await browser()('GET', '/orders/to-rate')).status, 401);

  assert.equal((await customer('POST', `/orders/${asked.id}/review`, { rating: 4 })).status, 204);
  assert.notEqual((await customer('GET', '/orders/to-rate')).data?.id, asked.id);
  assert.equal((await other('POST', `/orders/${asked.id}/review`, { rating: 1 })).status, 404, 'not someone else\'s order');
});
