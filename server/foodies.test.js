import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), customer = browser(), stranger = browser(), guest = browser();
let riyaId, restaurantId, orderId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  const person = { phone: '9876543210', password: 'password1' };
  riyaId = (await customer('POST', '/auth/signup', { ...person, name: 'Riya Das', email: 'riya@example.com', role: 'customer' })).data.id;
  await stranger('POST', '/auth/signup', { ...person, name: 'Sam', email: 'sam@example.com', role: 'customer' });
  const addressId = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
  restaurantId = (await customer('GET', '/restaurants?q=forno')).data[0].id;
  const items = [{ id: (await customer('GET', `/restaurants/${restaurantId}`)).data.menu[0].id, quantity: 1 }];
  const { data: { total } } = await customer('POST', '/orders/quote', { restaurantId, items, addressId });
  orderId = (await customer('POST', '/orders', { restaurantId, items, addressId, total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') })).data.id;
  await pool.query("UPDATE orders SET status = 'delivered', delivered_at = now() WHERE id = $1", [orderId]);
  assert.equal((await customer('POST', `/orders/${orderId}/review`, { rating: 5, comment: 'Crisp base' })).status, 204);
});

test('anyone can see a foodie profile with first name and reviews only', async () => {
  const { status, data } = await guest('GET', `/foodies/${riyaId}`);
  assert.equal(status, 200);
  assert.deepEqual([data.name, data.level, data.photo_count, data.is_mine], ['Riya', 'Foodie', 0, false]);
  assert.deepEqual(data.reviews.map((v) => [v.restaurant_id, v.comment]), [[restaurantId, 'Crisp base']]);
  for (const key of ['email', 'phone', 'password_hash', 'lat']) assert.equal(data[key], undefined, key);
  assert.equal((await customer('GET', `/foodies/${riyaId}`)).data.is_mine, true);
  // The restaurant page links the review to the profile.
  assert.equal((await guest('GET', `/restaurants/${restaurantId}`)).data.reviews[0].customer_id, riyaId);

  const adminId = (await admin('GET', '/auth/me')).data.id;
  for (const id of [adminId, 99999, 'abc']) assert.equal((await guest('GET', `/foodies/${id}`)).status, 404, String(id));
});

test('a hidden profile is seen only by its owner, and hidden reviews are left out', async () => {
  assert.equal((await guest('PUT', '/foodies/me', { public: false })).status, 401);
  assert.equal((await customer('PUT', '/foodies/me', { public: 'no' })).status, 400);
  assert.equal((await customer('PUT', '/foodies/me', { public: false })).status, 204);
  assert.equal((await stranger('GET', `/foodies/${riyaId}`)).status, 404);
  assert.equal((await customer('GET', `/foodies/${riyaId}`)).data.profile_public, false);
  assert.equal((await guest('GET', `/restaurants/${restaurantId}`)).data.reviews[0].customer_id, null);
  assert.equal((await customer('PUT', '/foodies/me', { public: true })).status, 204);

  await pool.query('UPDATE reviews SET is_hidden = TRUE WHERE order_id = $1', [orderId]);
  assert.deepEqual((await guest('GET', `/foodies/${riyaId}`)).data.reviews, []);
  await pool.query("UPDATE users SET status = 'blocked' WHERE id = $1", [riyaId]);
  assert.equal((await guest('GET', `/foodies/${riyaId}`)).status, 404);
});
