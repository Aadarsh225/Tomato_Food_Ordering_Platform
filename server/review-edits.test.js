import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const customer = browser(), stranger = browser();
let restaurantId, customerId;

before(async () => {
  customerId = (await customer('POST', '/auth/signup', { name: 'Riya Das', email: 'riya@example.com', phone: '9876543210', password: 'password1', role: 'customer' })).data.id;
  await stranger('POST', '/auth/signup', { name: 'Other', email: 'other@example.com', phone: '9876543211', password: 'password1', role: 'customer' });
  restaurantId = (await customer('GET', '/restaurants?q=forno')).data[0].id;
});

async function delivered() {
  const { rows: [{ id }] } = await pool.query(
    `INSERT INTO orders (customer_id, restaurant_id, address, area, lat, lng, payment_method, subtotal, delivery_fee, tax, total, delivery_code, request_id, status, delivered_at)
     VALUES ($1, $2, '12 Temple Road', 'Patia', 20.35, 85.82, 'cod', 300, 35, 0, 335, '1234', $3, 'delivered', now()) RETURNING id`,
    [customerId, restaurantId, randomBytes(16).toString('hex')],
  );
  return id;
}
const edit = (id, body, who = customer) => who('PUT', `/orders/${id}/review`, body).then((r) => r.status);

test('a customer can change their stars and words for a day', async () => {
  const id = await delivered();
  assert.equal(await edit(id, { rating: 4 }), 404, 'not rated yet');
  assert.equal((await customer('POST', `/orders/${id}/review`, { rating: 2, comment: 'Cold pizza.' })).status, 204);
  assert.equal((await customer('GET', `/orders/${id}`)).data.review.editable, true);

  for (const bad of [{}, { rating: 0 }, { rating: 4, comment: 'x'.repeat(501) }]) assert.equal(await edit(id, bad), 400, JSON.stringify(bad));
  assert.equal(await edit(id, { rating: 4 }, stranger), 404, 'not their order');
  assert.equal(await edit(id, { rating: 4, comment: '  Reheated, and it was fine.  ' }), 204);
  const { review } = (await customer('GET', `/orders/${id}`)).data;
  assert.deepEqual([review.rating, review.comment, Boolean(review.edited_at)], [4, 'Reheated, and it was fine.', true]);
  const shown = (await browser()('GET', `/restaurants/${restaurantId}`)).data.reviews.find((r) => r.id === id);
  assert.ok(shown.edited_at, 'the restaurant page can say it was edited');

  await pool.query("UPDATE reviews SET created_at = now() - interval '25 hours' WHERE order_id = $1", [id]);
  assert.equal((await customer('GET', `/orders/${id}`)).data.review.editable, false);
  assert.equal(await edit(id, { rating: 5 }), 409, 'too late');
});
