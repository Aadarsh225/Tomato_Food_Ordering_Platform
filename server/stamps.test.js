import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), owner = browser(), customer = browser();
let restaurantId, cart;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  restaurantId = (await customer('GET', '/restaurants?q=forno')).data[0].id;
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, { name: 'Rosa', email: 'rosa@example.com', phone: '9876543211', password: 'password1' });
  await owner('POST', '/auth/login', { email: 'rosa@example.com', password: 'password1' });
  await pool.query("UPDATE restaurants SET opens_at = '00:00', closes_at = '23:59' WHERE id = $1", [restaurantId]);
  await customer('POST', '/auth/signup', { name: 'Riya', email: 'riya@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  const addressId = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
  const dish = (await customer('GET', `/restaurants/${restaurantId}`)).data.menu.find((d) => !d.sizes.length && d.price >= 200);
  cart = { restaurantId, addressId, items: [{ id: dish.id, quantity: 1 }] };
});

const quote = async () => (await customer('POST', '/orders/quote', cart)).data;
const order = async () => {
  const { total } = await quote();
  const { status, data } = await customer('POST', '/orders', { ...cart, total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') });
  assert.equal(status, 201, JSON.stringify(data));
  return (await pool.query('SELECT id, deal_discount, deal_text FROM orders WHERE id = $1', [data.id])).rows[0];
};
const card = async () => (await customer('GET', `/restaurants/${restaurantId}`)).data.stamps;

test('every third order gets the reward, paid like the restaurant deal; cancelled orders do not count', async () => {
  assert.equal(await card(), null, 'no card yet');
  assert.equal((await owner('PUT', '/kitchen/stamps', { every: 3, reward: 100 })).status, 204);
  assert.deepEqual([(await owner('GET', '/kitchen/menu')).data.stamp_every, (await browser()('GET', `/restaurants/${restaurantId}`)).data.stamps.have], [3, 0]);

  const first = await order();
  assert.deepEqual([first.deal_discount, first.deal_text], [0, null]);
  const cancelled = await order();
  await customer('POST', `/orders/${cancelled.id}/cancel`);
  await order();
  assert.deepEqual(await card(), { every: 3, reward: 100, have: 2, due: true });
  const bill = await quote();
  assert.deepEqual([bill.stamp_discount, bill.deal_discount, bill.deal_text], [100, 100, 'Stamp card reward']);

  const third = await order();
  assert.deepEqual([third.deal_discount, third.deal_text], [100, 'Stamp card reward']);
  assert.deepEqual(await card(), { every: 3, reward: 100, have: 0, due: false }, 'a new card starts');
  assert.equal((await quote()).stamp_discount, 0);
});

test('the reward adds to the deal, and only the owner sets or ends the card', async () => {
  await pool.query("UPDATE orders SET status = 'delivered' WHERE restaurant_id = $1 AND status <> 'cancelled'", [restaurantId]);
  await order();
  await order();
  await pool.query("UPDATE restaurants SET deal_kind = 'flat', deal_amount = 50, deal_max = NULL, deal_min = 0 WHERE id = $1", [restaurantId]);
  const bill = await quote();
  assert.deepEqual([bill.deal_discount, bill.stamp_discount, bill.deal_text], [150, 100, 'Flat ₹50 off + Stamp card reward']);

  for (const [body, error] of [[{ every: 2, reward: 100 }, 'Give the reward on every 3rd to 10th order.'], [{ every: 5, reward: 600 }, 'The reward must be ₹20 to ₹500 off.'], [{}, 'Give the reward on every 3rd to 10th order.']]) {
    assert.equal((await owner('PUT', '/kitchen/stamps', body)).data.error, error);
  }
  assert.equal((await customer('PUT', '/kitchen/stamps', { every: 3, reward: 100 })).status, 403);
  assert.equal((await owner('PUT', '/kitchen/stamps', { every: null })).status, 204);
  assert.equal(await card(), null);
  assert.equal((await quote()).stamp_discount, 0);
});
