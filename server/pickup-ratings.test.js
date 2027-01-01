import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const agent = browser(), other = browser(), customer = browser();
let restaurantId, customerId, agentId;

before(async () => {
  restaurantId = (await agent('GET', '/restaurants?q=forno')).data[0].id;
  agentId = (await agent('POST', '/auth/signup', { name: 'Imran Khan', email: 'imran@example.com', phone: '9876543212', password: 'password1', role: 'agent', vehicle: 'Scooter' })).data.id;
  await other('POST', '/auth/signup', { name: 'Other', email: 'other@example.com', phone: '9876543213', password: 'password1', role: 'agent', vehicle: 'Scooter' });
  await pool.query("UPDATE users SET status = 'active' WHERE role = 'agent'");
  customerId = (await customer('POST', '/auth/signup', { name: 'Riya Das', email: 'riya@example.com', phone: '9876543210', password: 'password1', role: 'customer' })).data.id;
});

async function order(status) {
  const { rows: [{ id }] } = await pool.query(
    `INSERT INTO orders (customer_id, restaurant_id, agent_id, address, area, lat, lng, payment_method, subtotal, delivery_fee, tax, total, delivery_code, request_id, status)
     VALUES ($1, $2, $3, '12 Temple Road', 'Patia', 20.35, 85.82, 'cod', 300, 35, 0, 335, '1234', $4, $5) RETURNING id`,
    [customerId, restaurantId, agentId, randomBytes(16).toString('hex'), status],
  );
  return id;
}
const rate = (id, body, who = agent) => who('POST', `/agent/orders/${id}/pickup-rating`, body);

test('the agent rates the pickup once, with problems only for low ratings', async () => {
  assert.equal((await rate(await order('ready'), { rating: 4 })).status, 409, 'not before pickup');
  const id = await order('picked_up');
  assert.equal((await rate(id, { rating: 4 }, other)).status, 404, 'not their delivery');
  for (const bad of [{}, { rating: 0 }, { rating: 6 }, { rating: 3.5 }, { rating: '4' }, { rating: 2, problems: ['cold'] }, { rating: 2, problems: 'kept_waiting' }, { rating: 4, problems: ['poor_packing'] }]) {
    assert.equal((await rate(id, bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await rate(id, { rating: 2, problems: ['kept_waiting', 'kept_waiting', 'poor_packing'] })).status, 204);
  assert.equal((await rate(id, { rating: 5 })).status, 409, 'once');
  const { rows: [saved] } = await pool.query('SELECT pickup_rating, pickup_problems FROM orders WHERE id = $1', [id]);
  assert.deepEqual(saved, { pickup_rating: 2, pickup_problems: ['kept_waiting', 'poor_packing'] });
  await pool.query("UPDATE orders SET status = 'delivered' WHERE id <> $1", [id]);
  assert.equal((await agent('GET', '/agent')).data.delivery.pickup_rating, 2, 'the agent sees they rated it');

  assert.equal((await rate(await order('delivered'), { rating: 5 })).status, 204, 'after delivery too');
});

test('the restaurant sees how agents rated its pickups', async () => {
  const admin = browser(), kitchen = browser();
  const owner = { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' };
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, owner);
  await kitchen('POST', '/auth/login', owner);
  await pool.query("UPDATE orders SET created_at = now() - interval '20 days' WHERE id = $1", [await order('delivered')]);
  const old = (await pool.query('SELECT max(id) AS id FROM orders')).rows[0].id;
  assert.equal((await rate(old, { rating: 1, problems: ['poor_packing'] })).status, 204);

  const week = (await kitchen('GET', '/kitchen/insights?days=7')).data.pickup;
  assert.deepEqual(week, { rating: 3.5, count: 2, kept_waiting: 1, poor_packing: 1 }, 'the 2 and 5 from the first test');
  assert.deepEqual((await kitchen('GET', '/kitchen/insights?days=30')).data.pickup, { rating: 2.7, count: 3, kept_waiting: 1, poor_packing: 2 });
});
