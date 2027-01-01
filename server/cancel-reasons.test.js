import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const customer = browser(), admin = browser(), kitchen = browser();
let cart;

before(async () => {
  await customer('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  const [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  const dish = (await customer('GET', `/restaurants/${restaurantId}`)).data.menu.find((d) => d.name === 'Penne Arrabbiata');
  cart = { restaurantId, items: [{ id: dish.id, quantity: 1 }], pickup: true };
});

const place = async () => {
  const { total } = (await customer('POST', '/orders/quote', cart)).data;
  return (await customer('POST', '/orders', { ...cart, total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') })).data.id;
};
const whyOf = async (id) => (await pool.query('SELECT status, cancel_why FROM orders WHERE id = $1', [id])).rows[0];

test('a customer may say why they cancelled', async () => {
  const id = await place();
  for (const why of ['bored', 1, '']) assert.equal((await customer('POST', `/orders/${id}/cancel`, { why })).status, 400, JSON.stringify(why));
  assert.equal((await whyOf(id)).status, 'placed', 'a bad reason cancels nothing');
  assert.equal((await customer('POST', `/orders/${id}/cancel`, { why: 'too_long' })).status, 204);
  assert.deepEqual(await whyOf(id), { status: 'cancelled', cancel_why: 'too_long' });

  const other = await place();
  assert.equal((await customer('POST', `/orders/${other}/cancel`)).status, 204, 'the reason is optional');
  assert.deepEqual(await whyOf(other), { status: 'cancelled', cancel_why: null });
});

test('the restaurant sees how many orders customers cancelled, and why', async () => {
  const owner = { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' };
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await admin('POST', `/admin/restaurants/${cart.restaurantId}/login`, owner);
  await kitchen('POST', '/auth/login', owner);
  await pool.query("UPDATE orders SET status = 'cancelled', cancel_reason = 'Out of stock' WHERE id = $1", [await place()]);
  assert.deepEqual((await kitchen('GET', '/kitchen/insights?days=7')).data.cancelled, { count: 2, changed_mind: 0, mistake: 0, too_long: 1, wrong_details: 0 }, 'not ones the kitchen cancelled');
});
