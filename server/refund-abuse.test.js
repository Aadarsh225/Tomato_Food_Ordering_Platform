import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), support = browser(), customer = browser();
let customerId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await admin('POST', '/admin/team', { name: 'Sam Support', email: 'sam@example.com', phone: '9876543213', password: 'password1' });
  await support('POST', '/auth/login', { email: 'sam@example.com', password: 'password1' });
  await customer('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  ({ rows: [{ id: customerId }] } = await pool.query("SELECT id FROM users WHERE email = 'asha@example.com'"));
});

/** A delivered order with a help request about it, `daysAgo`, refunded by support if `refund` is given. */
async function complaint(problem, daysAgo = 1, refund = null) {
  const { rows: [{ id }] } = await pool.query(
    `INSERT INTO orders (customer_id, restaurant_id, address, area, payment_method, subtotal, delivery_fee, tax, total, delivery_code, request_id, status, delivered_at)
     VALUES ($1, 1, 'x', 'Patia', 'cod', 300, 35, 0, 335, '1234', $2, 'delivered', now() - make_interval(days => $3)) RETURNING id`,
    [customerId, randomBytes(16).toString('hex'), daysAgo],
  );
  const { rows: [request] } = await pool.query(
    "INSERT INTO support_requests (order_id, problem, created_at) VALUES ($1, $2, now() - make_interval(days => $3)) RETURNING id", [id, problem, daysAgo],
  );
  if (refund) await pool.query("INSERT INTO wallet_entries (user_id, amount, kind, order_id, created_at) VALUES ($1, $2, 'support', $3, now() - make_interval(days => $4))", [customerId, refund, id, daysAgo]);
  return request.id;
}
const risk = async () => (await support('GET', '/admin/customers?q=asha')).data[0].risk;
const flagged = async () => (await support('GET', '/admin/customers?flagged=1')).data.map((c) => c.name);

test('refunds and dish complaints in 60 days are counted, and 3 of either flags the customer', async () => {
  await complaint('missing', 70, 200); // too long ago
  await complaint('late', 2); // not about the dishes
  await complaint('missing', 3, 150);
  await complaint('wrong', 2, 100);
  assert.deepEqual(await risk(), { refunds: 2, refunded: 250, complaints: 2, orders: 3, cod_refusals: 0, cleared_at: null, flagged: false });
  assert.deepEqual(await flagged(), []);

  const latest = await complaint('quality', 1);
  assert.equal((await risk()).flagged, true, 'three complaints about dishes');
  assert.deepEqual(await flagged(), ['Asha']);
  const request = (await support('GET', '/admin/support')).data.find((r) => r.id === latest);
  assert.deepEqual([request.customer_risk.flagged, request.customer_risk.refunds, request.customer_risk.complaints], [true, 2, 3], 'support sees it on the request before refunding');
});

test('only an admin clears the flag, with a note in the log; counting then starts again', async () => {
  const note = { note: 'Checked with the restaurant: the dishes really were missing.' };
  assert.equal((await support('POST', `/admin/customers/${customerId}/clear-risk`, note)).status, 403);
  assert.equal((await admin('POST', `/admin/customers/${customerId}/clear-risk`, { note: 'ok' })).status, 400);
  assert.equal((await admin('POST', '/admin/customers/999999/clear-risk', note)).status, 404);
  assert.equal((await admin('POST', `/admin/customers/${customerId}/clear-risk`, note)).status, 204);
  const cleared = await risk();
  assert.deepEqual([cleared.flagged, cleared.refunds, cleared.complaints], [false, 0, 0]);
  assert.ok(cleared.cleared_at);
  assert.deepEqual(await flagged(), []);

  let logged;
  for (let i = 0; i < 50 && !logged; i++) {
    ({ rows: [logged] } = await pool.query("SELECT details FROM admin_log WHERE path = $1", [`/customers/${customerId}/clear-risk`]));
    if (!logged) await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(logged.details.note, note.note);

  for (let i = 0; i < 3; i++) await complaint('other', 0, 50);
  assert.deepEqual([(await risk()).refunds, (await risk()).flagged], [3, true], 'three new refunds flag them again');
  assert.equal((await customer('GET', '/admin/customers')).status, 403);
});
