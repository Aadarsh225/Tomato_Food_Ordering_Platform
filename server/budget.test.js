import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const customer = browser(), agent = browser();
let customerId, restaurantId;

before(async () => {
  customerId = (await customer('POST', '/auth/signup', { name: 'Riya Das', email: 'riya@example.com', phone: '9876543210', password: 'password1', role: 'customer' })).data.id;
  await agent('POST', '/auth/signup', { name: 'Sonu', email: 'sonu@example.com', phone: '9876543212', password: 'password1', role: 'agent', vehicle: 'Scooter' });
  restaurantId = (await customer('GET', '/restaurants?q=forno')).data[0].id;
});

const order = (total, status, when = 'now()', wallet = 0) => pool.query(
  `INSERT INTO orders (customer_id, restaurant_id, address, area, payment_method, subtotal, delivery_fee, tax, total, wallet_used, delivery_code, request_id, status, created_at)
   VALUES ($1, $2, '12 Temple Road', 'Patia', 'cod', $3, 0, 0, $3, $4, '1234', $5, $6, ${when})`,
  [customerId, restaurantId, total, wallet, randomBytes(16).toString('hex'), status],
);

test('the customer sets a monthly budget and sees this month\'s spending', async () => {
  assert.equal((await agent('GET', '/account/budget')).status, 403);
  await order(600, 'delivered');
  await order(300, 'preparing', 'now()', 100);
  await order(999, 'cancelled');
  await order(999, 'awaiting_payment');
  await order(999, 'delivered', "now() - interval '40 days'");

  const { data: none } = await customer('GET', '/account/budget');
  assert.deepEqual([none.budget, none.spent], [null, 1000], 'wallet money counts, cancelled, unpaid and last month do not');
  assert.match(none.month, /^[A-Z][a-z]+$/);

  assert.equal((await customer('PUT', '/account/budget', { budget: 100 })).status, 400);
  assert.equal((await customer('PUT', '/account/budget', { budget: '4000' })).status, 400);
  assert.deepEqual((await customer('PUT', '/account/budget', { budget: 4000 })).data.budget, 4000);
  assert.equal((await customer('GET', '/account/budget')).data.budget, 4000);
  assert.equal((await customer('GET', '/account/data')).data.profile.monthly_budget, 4000, 'in the data download');
  assert.equal((await customer('PUT', '/account/budget', { budget: null })).data.budget, null);
});
