import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), customer = browser(), kitchen = browser();
const owner = { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' };
const dish = { category: 'Mains', name: 'Dum Biryani', description: '', price: 250, is_veg: false, is_bestseller: false, is_available: true };
let restaurantId, id;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, owner);
  await kitchen('POST', '/auth/login', owner);
});

const cart = (quantity) => ({ restaurantId, items: [{ id, quantity }], pickup: true });
const place = async (quantity) => {
  const { total } = (await customer('POST', '/orders/quote', cart(quantity))).data;
  return customer('POST', '/orders', { ...cart(quantity), total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') });
};
const left = async () => (await customer('GET', `/restaurants/${restaurantId}`)).data.menu.find((d) => d.id === id).stock_left;

test('a dish with a daily stock counts down, sells out, and comes back when an order is cancelled or a new day starts', async () => {
  assert.equal((await kitchen('POST', '/kitchen/items', { ...dish, daily_stock: 0 })).status, 400);
  ({ id } = (await kitchen('POST', '/kitchen/items', { ...dish, daily_stock: 3 })).data);
  assert.equal(await left(), 3);

  const tooMany = (await customer('POST', '/orders/quote', cart(4))).data;
  assert.deepEqual([tooMany.unavailable, tooMany.only_left], [[0], { 0: 3 }]);
  const first = (await place(2)).data.id;
  assert.equal(await left(), 1);
  assert.equal((await place(2)).status, 409, 'only one left');
  assert.equal((await place(1)).status, 201);
  assert.equal(await left(), 0);
  assert.deepEqual((await customer('POST', '/orders/quote', cart(1))).data.only_left, { 0: 0 }, 'sold out');

  assert.equal((await customer('POST', `/orders/${first}/cancel`)).status, 204);
  assert.equal(await left(), 2, 'a cancelled order gives its portions back');
  await pool.query("UPDATE orders SET created_at = now() - interval '1 day'");
  assert.equal(await left(), 3, 'a new day starts full');

  await kitchen('PUT', `/kitchen/items/${id}`, { ...dish, daily_stock: null });
  assert.equal(await left(), null, 'no limit');
});

test('two orders at once cannot both take the last one', async () => {
  await kitchen('PUT', `/kitchen/items/${id}`, { ...dish, daily_stock: 1 });
  await pool.query("UPDATE orders SET created_at = now() - interval '1 day'");
  const { total } = (await customer('POST', '/orders/quote', cart(1))).data;
  const other = browser();
  await other('POST', '/auth/signup', { name: 'Ben', email: 'ben@example.com', phone: '9876543212', password: 'password1', role: 'customer' });
  const statuses = (await Promise.all([customer, other].map((who) => who('POST', '/orders', { ...cart(1), total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') })))).map((r) => r.status).sort();
  assert.deepEqual(statuses, [201, 409]);
});
