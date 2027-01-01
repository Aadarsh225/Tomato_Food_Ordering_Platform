import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const customer = browser(), agent = browser();
let customerId, agentId, restaurantId;

before(async () => {
  customerId = (await customer('POST', '/auth/signup', { name: 'Riya Das', email: 'riya@example.com', phone: '9876543210', password: 'password1', role: 'customer' })).data.id;
  agentId = (await agent('POST', '/auth/signup', { name: 'Sonu Kumar', email: 'sonu@example.com', phone: '9876543212', password: 'password1', role: 'agent', vehicle: 'Scooter' })).data.id;
  await pool.query("UPDATE users SET status = 'active' WHERE id = $1", [agentId]);
  restaurantId = (await customer('GET', '/restaurants?q=forno')).data[0].id;
});

const delivered = async () => (await pool.query(
  `INSERT INTO orders (customer_id, restaurant_id, agent_id, address, area, payment_method, subtotal, delivery_fee, tax, total, delivery_code, request_id, status)
   VALUES ($1, $2, $3, '12 Temple Road', 'Patia', 'cod', 300, 35, 0, 335, '1234', $4, 'delivered') RETURNING id`,
  [customerId, restaurantId, agentId, randomBytes(16).toString('hex')],
)).rows[0].id;
const review = async (body) => {
  const id = await delivered();
  return { id, status: (await customer('POST', `/orders/${id}/review`, { rating: 5, ...body })).status };
};

test('a customer compliments a delivery they rated 4 or 5 stars', async () => {
  assert.equal((await review({ agentRating: 5, compliments: ['rude'] })).status, 400);
  assert.equal((await review({ agentRating: 5, compliments: ['polite', 'polite'] })).status, 400);
  assert.equal((await review({ agentRating: 3, compliments: ['polite'] })).status, 400, 'not with a low rating');
  assert.equal((await review({ compliments: ['polite'] })).status, 400, 'not without a delivery rating');

  const { id, status } = await review({ agentRating: 5, compliments: ['extra_mile', 'polite'] });
  assert.equal(status, 204);
  const { rows: [{ agent_compliments }] } = await pool.query('SELECT agent_compliments FROM reviews WHERE order_id = $1', [id]);
  assert.deepEqual(agent_compliments, ['polite', 'extra_mile'], 'kept in a fixed order');
  assert.equal((await review({ agentRating: 4 })).status, 204, 'compliments are optional');
});

test('the agent sees how often they were praised in the last 90 days', async () => {
  await review({ agentRating: 5, compliments: ['polite', 'on_time'] });
  const { id } = await review({ agentRating: 5, compliments: ['on_time'] });
  await pool.query("UPDATE reviews SET created_at = now() - interval '91 days' WHERE order_id = $1", [id]);
  assert.deepEqual((await agent('GET', '/agent/compliments')).data, [{ kind: 'polite', count: 2 }, { kind: 'extra_mile', count: 1 }, { kind: 'on_time', count: 1 }]);
  assert.equal((await customer('GET', '/agent/compliments')).status, 403);
});
