import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { notificationsSaved } from './live.js';

const admin = browser(), owner = browser(), agent = browser(), other = browser();
let restaurantId, customerId, agentId, ownerId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  restaurantId = (await agent('GET', '/restaurants?q=forno')).data[0].id;
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, { name: 'Rosa', email: 'rosa@example.com', phone: '9876543211', password: 'password1' });
  await owner('POST', '/auth/login', { email: 'rosa@example.com', password: 'password1' });
  agentId = (await agent('POST', '/auth/signup', { name: 'Imran Khan', email: 'imran@example.com', phone: '9876543212', password: 'password1', role: 'agent', vehicle: 'Scooter' })).data.id;
  await other('POST', '/auth/signup', { name: 'Other', email: 'other@example.com', phone: '9876543213', password: 'password1', role: 'agent', vehicle: 'Scooter' });
  await pool.query("UPDATE users SET status = 'active' WHERE role = 'agent'");
  ({ rows: [{ id: customerId }] } = await pool.query(
    "INSERT INTO users (name, email, phone, password_hash, role) VALUES ('Riya', 'riya@example.com', '9876543210', 'x', 'customer') RETURNING id",
  ));
  ({ rows: [{ id: ownerId }] } = await pool.query("SELECT id FROM users WHERE email = 'rosa@example.com'"));
});

/** An order of Forno Rosso's given to the agent; with `waited`, picked up that many minutes after they arrived, 5 days ago. */
async function order({ status = 'preparing', waited = null } = {}) {
  const { rows: [{ id }] } = await pool.query(
    `INSERT INTO orders (customer_id, restaurant_id, agent_id, address, area, payment_method, subtotal, delivery_fee, tax, total, delivery_code, request_id, status, created_at, agent_arrived_at)
     VALUES ($1, $2, $3, '12 Temple Road', 'Patia', 'cod', 300, 35, 0, 335, '1234', $4, $5, now() - interval '5 days', CASE WHEN $6::int IS NOT NULL THEN now() - interval '5 days' END) RETURNING id`,
    [customerId, restaurantId, agentId, randomBytes(16).toString('hex'), status, waited],
  );
  if (waited !== null) await pool.query("INSERT INTO order_events (order_id, status, message, notified, created_at) VALUES ($1, 'picked_up', 'On the way', TRUE, now() - interval '5 days' + make_interval(mins => $2))", [id, waited]);
  return id;
}

test('the agent says they are at the counter, and the kitchen is told once', async () => {
  const id = await order();
  const arrive = (who = agent) => who('POST', `/agent/orders/${id}/arrived`);
  assert.equal((await arrive(other)).status, 404, 'not their delivery');
  assert.equal((await arrive()).status, 204);
  const { rows: [{ agent_arrived_at: first }] } = await pool.query('SELECT agent_arrived_at FROM orders WHERE id = $1', [id]);
  assert.ok(first);
  assert.equal((await arrive()).status, 204, 'saying it twice is fine');
  const { rows: [{ agent_arrived_at: again }] } = await pool.query('SELECT agent_arrived_at FROM orders WHERE id = $1', [id]);
  assert.deepEqual(again, first, 'the first time counts');

  await notificationsSaved();
  const { rows } = await pool.query('SELECT title FROM notifications WHERE user_id = $1', [ownerId]);
  assert.deepEqual(rows.map((r) => r.title), [`Imran Khan is here for order #${id}`]);
  await pool.query("UPDATE orders SET status = 'confirmed', created_at = now() WHERE id = $1", [id]);
  const kitchen = (await owner('GET', '/kitchen')).data.orders.find((o) => o.id === id);
  assert.equal(new Date(kitchen.agent_arrived_at).getTime(), first.getTime());

  await pool.query("UPDATE orders SET status = 'picked_up' WHERE id = $1", [id]);
  assert.equal((await arrive()).data.error, 'You can only say you are at the restaurant before picking up.');
  await pool.query("UPDATE orders SET status = 'cancelled' WHERE id = $1", [id]);
});

test('a restaurant where agents often wait 10 minutes or more gets a warning', async () => {
  const warning = async () => (await admin('GET', '/admin/restaurant-warnings')).data.find((w) => w.kind === 'agents_waited');
  for (const waited of [2, 3, 4, 5, 6, 7, 8, 12]) await order({ status: 'delivered', waited });
  await order({ status: 'delivered' });
  await order({ status: 'delivered', waited: 15 });
  assert.equal(await warning(), undefined, '2 of 11 is under 20%');
  await order({ status: 'delivered', waited: 10 });
  const w = await warning();
  assert.equal(w.text, 'Delivery agents waited 10 minutes or more at the counter in 3 of 12 orders (25%) in the last 30 days.');
  assert.equal((await admin('POST', `/admin/restaurant-warnings/${restaurantId}/dismiss`, { kind: 'agents_waited', note: 'Spoke to the owner' })).status, 201);
  assert.equal(await warning(), undefined);
});
