import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const customer = browser(), admin = browser(), support = browser();
let cart;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await admin('POST', '/admin/team', { name: 'Sam Support', email: 'sam@example.com', phone: '9876543213', password: 'password1' });
  await support('POST', '/auth/login', { email: 'sam@example.com', password: 'password1' });
  await customer('POST', '/auth/signup', { name: 'Riya Das', email: 'riya@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  const addressId = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
  const restaurantId = (await customer('GET', '/restaurants?q=forno')).data[0].id;
  const { menu } = (await customer('GET', `/restaurants/${restaurantId}`)).data;
  cart = { restaurantId, addressId, items: [{ id: menu[0].id, quantity: 1 }], paymentMethod: 'cod' };
});

/** A delivered order with an open help request; returns the order and request IDs. */
async function helpWith() {
  const { data: { total } } = await customer('POST', '/orders/quote', cart);
  const { data: { id } } = await customer('POST', '/orders', { ...cart, total, requestId: randomBytes(16).toString('hex') });
  await pool.query("UPDATE orders SET status = 'delivered', delivered_at = now() WHERE id = $1", [id]);
  await customer('POST', `/support/${id}`, { problem: 'late', details: 'It came an hour late' });
  const { rows: [request] } = await pool.query('SELECT id FROM support_requests WHERE order_id = $1', [id]);
  return [id, request.id];
}
const rate = (orderId, body) => customer('POST', `/support/${orderId}/rating`, body);
const view = async (orderId) => (await customer('GET', `/support/${orderId}`)).data.request;

test('a customer rates the help once, after support closes the request', async () => {
  const [orderId, requestId] = await helpWith();
  assert.equal((await rate(orderId, { rating: 5 })).status, 409, 'not while it is open');
  assert.equal((await view(orderId)).can_rate, false);

  assert.equal((await support('POST', `/admin/support/${requestId}/close`)).status, 204);
  assert.equal((await view(orderId)).can_rate, true);
  assert.equal((await rate(orderId, { rating: 6 })).data.error, 'Choose 1 to 5 stars.');
  assert.equal((await rate(orderId, { rating: 2, comment: ' Nobody said sorry ' })).status, 204);
  const seen = await view(orderId);
  assert.deepEqual([seen.help_rating, seen.can_rate], [2, false]);
  assert.equal((await rate(orderId, { rating: 5 })).status, 409, 'only once');

  const { rows: [saved] } = await pool.query('SELECT help_comment, closed_by IS NOT NULL AS has_closer FROM support_requests WHERE id = $1', [requestId]);
  assert.deepEqual(saved, { help_comment: 'Nobody said sorry', has_closer: true });
});

test('a week after closing it is too late, and admins see ratings by who closed', async () => {
  const [late, lateRequest] = await helpWith();
  await admin('POST', `/admin/support/${lateRequest}/close`);
  await pool.query("UPDATE support_requests SET closed_at = now() - interval '8 days' WHERE id = $1", [lateRequest]);
  assert.equal((await rate(late, { rating: 4 })).status, 409);

  const [good, goodRequest] = await helpWith();
  await support('POST', `/admin/support/${goodRequest}/close`);
  await rate(good, { rating: 5 });

  const { data } = await admin('GET', '/admin/support/ratings');
  assert.deepEqual(data.people, [{ name: 'Sam Support', rated: 2, average: 3.5 }]);
  assert.deepEqual(data.low.map((l) => [l.rating, l.comment, l.closed_by]), [[2, 'Nobody said sorry', 'Sam Support']]);
  assert.equal((await support('GET', '/admin/support/ratings')).status, 403, 'support staff do not see ratings');
});
