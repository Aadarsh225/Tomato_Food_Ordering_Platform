import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { notificationsSaved } from './live.js';

const admin = browser(), agent = browser(), other = browser(), customer = browser();
let restaurantId, customerId, agentId, home;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  restaurantId = (await agent('GET', '/restaurants?q=forno')).data[0].id;
  agentId = (await agent('POST', '/auth/signup', { name: 'Imran Khan', email: 'imran@example.com', phone: '9876543212', password: 'password1', role: 'agent', vehicle: 'Scooter' })).data.id;
  await other('POST', '/auth/signup', { name: 'Other', email: 'other@example.com', phone: '9876543213', password: 'password1', role: 'agent', vehicle: 'Scooter' });
  await pool.query("UPDATE users SET status = 'active' WHERE role = 'agent'");
  customerId = (await customer('POST', '/auth/signup', { name: 'Riya Das', email: 'riya@example.com', phone: '9876543210', password: 'password1', role: 'customer' })).data.id;
  home = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.35, lng: 85.82 })).data;
  await customer('POST', '/addresses', { label: 'Work', line: '4 Infocity Lane', area: 'Patia', lat: 20.34, lng: 85.81 });
});

async function order(status) {
  const { rows: [{ id }] } = await pool.query(
    `INSERT INTO orders (customer_id, restaurant_id, agent_id, address, area, lat, lng, payment_method, subtotal, delivery_fee, tax, total, delivery_code, request_id, status)
     VALUES ($1, $2, $3, '12 Temple Road', 'Patia', 20.35, 85.82, 'cod', 300, 35, 0, 335, '1234', $4, $5) RETURNING id`,
    [customerId, restaurantId, agentId, randomBytes(16).toString('hex'), status],
  );
  return id;
}
const report = (id, who = agent) => who('POST', `/agent/orders/${id}/wrong-pin`);
const flagged = async () => (await customer('GET', '/addresses')).data.filter((a) => a.pin_reported_at).map((a) => a.id);

test('the agent says the pin is wrong, and the customer is asked to move it', async () => {
  assert.equal((await report(await order('ready'))).status, 409, 'not before pickup');
  const id = await order('picked_up');
  assert.equal((await report(id, other)).status, 404, 'not their delivery');
  assert.equal((await report(id)).status, 204);
  assert.equal((await report(id)).status, 409, 'once');

  assert.deepEqual(await flagged(), [home.id], 'only the address with that pin');
  await pool.query("UPDATE orders SET status = 'delivered' WHERE id <> $1", [id]);
  assert.ok((await agent('GET', '/agent')).data.delivery.pin_reported_at, 'the agent sees they told the customer');
  await notificationsSaved();
  const { rows } = await pool.query('SELECT title, body, url FROM notifications WHERE user_id = $1', [customerId]);
  assert.deepEqual(rows, [{ title: 'Your delivery agent could not find you', body: 'Imran Khan says the map pin for 12 Temple Road is in the wrong place. Call or chat with them, and move the pin in Account for next time.', url: '/account' }]);

  assert.equal((await customer('PUT', `/addresses/${home.id}/pin`, { lat: 20.351, lng: 85.821 })).status, 204);
  assert.deepEqual(await flagged(), [], 'moving the pin clears it');
});
