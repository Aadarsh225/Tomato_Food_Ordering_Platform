import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { notificationsSaved } from './live.js';

const admin = browser(), owner = browser(), staff = browser(), customer = browser();
let restaurantId, ownerId, unfair, fair;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  restaurantId = (await customer('GET', '/restaurants?q=forno')).data[0].id;
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, { name: 'Rosa', email: 'rosa@example.com', phone: '9876543211', password: 'password1' });
  await owner('POST', '/auth/login', { email: 'rosa@example.com', password: 'password1' });
  await owner('POST', '/kitchen/staff', { name: 'Sam', email: 'sam@example.com', phone: '9876543212', password: 'password1' });
  await staff('POST', '/auth/login', { email: 'sam@example.com', password: 'password1' });
  await customer('POST', '/auth/signup', { name: 'Riya Das', email: 'riya@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  const { rows: [{ id: customerId }] } = await pool.query("SELECT id FROM users WHERE email = 'riya@example.com'");
  ({ rows: [{ id: ownerId }] } = await pool.query("SELECT id FROM users WHERE email = 'rosa@example.com'"));
  const review = async (comment) => {
    const { rows: [{ id }] } = await pool.query(
      `INSERT INTO orders (customer_id, restaurant_id, address, area, payment_method, subtotal, delivery_fee, tax, total, delivery_code, request_id, status)
       VALUES ($1, $2, '12 Temple Road', 'Patia', 'cod', 300, 35, 0, 335, '1234', $3, 'delivered') RETURNING id`,
      [customerId, restaurantId, randomBytes(16).toString('hex')],
    );
    await pool.query('INSERT INTO reviews (order_id, restaurant_id, rating, comment) VALUES ($1, $2, 1, $3)', [id, restaurantId, comment]);
    return id;
  };
  unfair = await review('Worst pizza ever, and I never even ordered pizza here');
  fair = await review('Cold and late');
});

const notes = async (userId) => (await notificationsSaved(), await pool.query('SELECT title FROM notifications WHERE user_id = $1 ORDER BY id', [userId])).rows.map((n) => n.title);
const report = (id, reason, who = owner) => who('POST', `/kitchen/reviews/${id}/report`, { reason });

test('an owner reports a review once, and admins are told', async () => {
  assert.equal((await report(unfair, 'Too short')).data.error, 'Enter a reason.');
  assert.equal((await report(unfair, 'This customer never ordered pizza from us', staff)).status, 403, 'owners only');
  assert.equal((await report(unfair, 'This customer never ordered pizza from us', customer)).status, 403);
  assert.equal((await report(unfair, 'This customer never ordered pizza from us')).status, 204);
  assert.equal((await report(fair, 'The food left us hot and on time')).status, 204);
  assert.equal((await report(unfair, 'Asking a second time, please')).data.error, 'You have already reported this review.');
  assert.equal((await report(999999, 'A review that is not there')).status, 404);

  const reviews = (await owner('GET', '/kitchen/reviews')).data;
  assert.deepEqual(reviews.filter((v) => v.report).map((v) => [v.id, v.report]).sort(), [[unfair, 'open'], [fair, 'open']].sort());
  const { rows: [{ id: adminId }] } = await pool.query("SELECT id FROM users WHERE role = 'admin'");
  assert.equal((await notes(adminId)).filter((t) => t === 'Forno Rosso reported a review').length, 2);
});

test('an admin hides one review and keeps the other, and the owner hears both', async () => {
  const open = (await admin('GET', '/admin/review-reports')).data;
  assert.deepEqual(open.map((r) => [r.status, r.restaurant, r.customer]), [['open', 'Forno Rosso', 'Riya'], ['open', 'Forno Rosso', 'Riya']]);
  assert.equal(open.find((r) => r.id === unfair).reason, 'This customer never ordered pizza from us');

  assert.equal((await admin('POST', `/admin/review-reports/${unfair}`, { decision: 'delete' })).status, 400);
  assert.equal((await admin('POST', `/admin/review-reports/${unfair}`, { decision: 'hide' })).status, 204);
  assert.equal((await admin('POST', `/admin/review-reports/${fair}`, { decision: 'keep' })).status, 204);
  assert.equal((await admin('POST', `/admin/review-reports/${fair}`, { decision: 'hide' })).status, 404, 'decided once');
  assert.equal((await owner('POST', `/admin/review-reports/${fair}`, { decision: 'hide' })).status, 403);

  const shown = (await customer('GET', `/restaurants/${restaurantId}`)).data.reviews.map((v) => v.id);
  assert.deepEqual([shown.includes(unfair), shown.includes(fair)], [false, true]);
  assert.deepEqual((await notes(ownerId)).slice(-2), ['The review you reported is hidden', 'The review you reported stays']);
  assert.deepEqual((await admin('GET', '/admin/review-reports')).data.map((r) => r.status).sort(), ['hidden', 'kept']);
});
