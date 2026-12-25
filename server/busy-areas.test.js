import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const agent = browser(), customer = browser();
let customerId;

before(async () => {
  await agent('POST', '/auth/signup', { name: 'Ravi Kumar', email: 'ravi@example.com', phone: '9876543212', password: 'password1', role: 'agent', vehicle: 'Scooter' });
  await pool.query("UPDATE users SET status = 'active' WHERE email = 'ravi@example.com'");
  await customer('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  ({ rows: [{ id: customerId }] } = await pool.query("SELECT id FROM users WHERE email = 'asha@example.com'"));
});

/** An order from the named restaurant, placed the given minutes ago, with the customer's home far from it. */
async function order(restaurant, minutesAgo = 5, status = 'placed') {
  await pool.query(
    `INSERT INTO orders (customer_id, restaurant_id, address, area, payment_method, subtotal, delivery_fee, tax, total, delivery_code, request_id, status, lat, lng, created_at)
     SELECT $1, id, '7 Secret Lane', 'Hidden Colony', 'cod', 300, 35, 0, 335, '1234', $2, $3, 20.35, 85.80, now() - make_interval(mins => $4) FROM restaurants WHERE name = $5`,
    [customerId, randomBytes(16).toString('hex'), status, minutesAgo, restaurant],
  );
}

test('agents see how many orders each area of their city had in the last hour, by where the restaurants are', async () => {
  for (let i = 0; i < 3; i++) await order('Forno Rosso');
  await order('Smash Street');
  await order('Smash Street', 70); // over an hour ago
  await order('Smash Street', 5, 'awaiting_payment'); // not paid yet
  const cuttack = (await pool.query("SELECT name FROM restaurants WHERE lat > 20.4 ORDER BY id LIMIT 1")).rows[0]?.name;
  if (cuttack) await order(cuttack); // another city

  const { status, data } = await agent('GET', '/agent/busy-areas');
  assert.equal(status, 200);
  assert.deepEqual(data.areas.map((a) => [a.area, a.orders]), [['Saheed Nagar', 3], ['Jaydev Vihar', 1]]);
  assert.deepEqual([data.areas[0].lat, data.areas[0].lng], [20.29, 85.85], 'Forno Rosso at 20.2903, 85.8462, rounded to its cell');
  assert.ok(!JSON.stringify(data).match(/Secret|Hidden|20\.35/), 'nothing about where customers are');
});

test('only agents can see it', async () => {
  assert.equal((await customer('GET', '/agent/busy-areas')).status, 403);
  assert.equal((await browser()('GET', '/agent/busy-areas')).status, 401);
});
