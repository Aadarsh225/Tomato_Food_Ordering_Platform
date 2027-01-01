import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), owner = browser();
let forno, other, riya, omar;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  [forno, other] = [(await owner('GET', '/restaurants?q=forno')).data[0].id, (await owner('GET', '/restaurants?q=dum')).data[0].id];
  await admin('POST', `/admin/restaurants/${forno}/login`, { name: 'Rosa', email: 'rosa@example.com', phone: '9876543211', password: 'password1' });
  await owner('POST', '/auth/login', { email: 'rosa@example.com', password: 'password1' });
  const add = async (name, phone) => (await pool.query("INSERT INTO users (name, email, phone, password_hash, role) VALUES ($1, $2, $3, 'x', 'customer') RETURNING id", [name, `${phone}@example.com`, phone])).rows[0].id;
  riya = await add('Riya Das', '9876543210');
  omar = await add('Omar Ali', '9876543213');
});

const order = async (customer, restaurant, status) => (await pool.query(
  `INSERT INTO orders (customer_id, restaurant_id, address, area, payment_method, subtotal, delivery_fee, tax, total, delivery_code, request_id, status)
   VALUES ($1, $2, '12 Temple Road', 'Patia', 'cod', 300, 35, 0, 335, '1234', $3, $4) RETURNING id`,
  [customer, restaurant, randomBytes(16).toString('hex'), status],
)).rows[0].id;

test('the kitchen sees how many times a customer ordered from it before', async () => {
  for (const status of ['delivered', 'delivered', 'delivered', 'cancelled']) await order(riya, forno, status);
  await order(riya, other, 'delivered');
  await order(omar, other, 'delivered');
  const riyaNow = await order(riya, forno, 'preparing');
  const omarNow = await order(omar, forno, 'placed');

  const { orders } = (await owner('GET', '/kitchen')).data;
  const past = (id) => orders.find((o) => o.id === id).past_orders;
  assert.equal(past(riyaNow), 3, 'delivered orders here only, not cancelled or elsewhere');
  assert.equal(past(omarNow), 0, 'a first order from this kitchen');
});
