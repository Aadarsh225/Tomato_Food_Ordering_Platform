import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), customer = browser();
let restaurantId, customerId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  await customer('POST', '/auth/signup', { name: 'Riya Das', email: 'riya@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  [{ id: customerId }] = (await pool.query("SELECT id FROM users WHERE email = 'riya@example.com'")).rows;
});

/** Adds an order to Forno Rosso; `ago` days back. */
async function order({ status = 'delivered', reason = null, ranOut = false, problem = null, ago = 1 } = {}) {
  const { rows: [{ id }] } = await pool.query(
    `INSERT INTO orders (customer_id, restaurant_id, address, area, payment_method, subtotal, delivery_fee, tax, total, delivery_code, request_id, status, cancel_reason, created_at)
     VALUES ($1, $2, '12 Temple Road', 'Patia', 'cod', 300, 35, 0, 335, '1234', $3, $4, $5, now() - make_interval(days => $6)) RETURNING id`,
    [customerId, restaurantId, randomBytes(16).toString('hex'), status, reason, ago],
  );
  await pool.query('INSERT INTO order_items (order_id, name, price, quantity, is_veg, ran_out) VALUES ($1, $2, 300, 1, true, $3)', [id, 'Penne', ranOut ? 'removed' : null]);
  if (problem) await pool.query('INSERT INTO support_requests (order_id, problem, is_open) VALUES ($1, $2, false)', [id, problem]);
}
const warnings = async () => (await admin('GET', '/admin/restaurant-warnings')).data.filter((w) => w.restaurant_id === restaurantId);

test('a restaurant is flagged only once it has enough orders, and only for what went wrong often', async () => {
  for (let i = 0; i < 6; i++) await order();
  await order({ status: 'cancelled', reason: 'The kitchen is too busy' });
  await order({ status: 'cancelled', reason: 'The kitchen is too busy' });
  await order({ problem: 'late' });
  assert.deepEqual(await warnings(), [], 'nine orders say too little');

  await order({ status: 'cancelled', reason: 'Customer cancelled' }); // not the kitchen's doing
  await order({ ranOut: true });
  await order({ problem: 'wrong' });
  await order({ status: 'cancelled', reason: 'A dish has run out', ago: 40 }); // too long ago
  assert.deepEqual((await warnings()).map((w) => [w.kind, w.count, w.orders, w.text]), [
    ['rejected', 2, 12, 'Rejected 2 of 12 orders (17%) in the last 30 days.'],
    ['complaints', 1, 12, 'Customers complained about the food in 1 of 12 orders (8%) in the last 30 days.'],
  ]);
});

test('an admin dismisses a warning with a note, which hides it for 30 days', async () => {
  const dismiss = (body, id = restaurantId) => admin('POST', `/admin/restaurant-warnings/${id}/dismiss`, body);
  assert.equal((await dismiss({ kind: 'rejected' })).status, 400, 'a note is needed');
  assert.equal((await dismiss({ kind: 'late', note: 'Spoke to the owner' })).status, 400);
  assert.equal((await dismiss({ kind: 'rejected', note: 'Spoke to the owner' }, 99999)).status, 404);
  assert.equal((await customer('POST', `/admin/restaurant-warnings/${restaurantId}/dismiss`, { kind: 'rejected', note: 'Spoke to the owner' })).status, 403);
  assert.equal((await dismiss({ kind: 'rejected', note: 'Spoke to the owner; two cooks were ill.' })).status, 201);
  assert.deepEqual((await warnings()).map((w) => w.kind), ['complaints']);
  await pool.query("UPDATE restaurant_warning_dismissals SET created_at = now() - interval '31 days'");
  assert.deepEqual((await warnings()).map((w) => w.kind), ['rejected', 'complaints'], 'it comes back once the note is old');
});
