import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { notificationsSaved } from './live.js';

const admin = browser(), kitchen = browser(), riya = browser(), asha = browser();
const owner = { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' };
let restaurantId, dish, other, riyaId, ashaId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  riyaId = (await riya('POST', '/auth/signup', { name: 'Riya Das', email: 'riya@example.com', phone: '9876543210', password: 'password1', role: 'customer' })).data.id;
  ashaId = (await asha('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543212', password: 'password1', role: 'customer' })).data.id;
  restaurantId = (await riya('GET', '/restaurants?q=forno')).data[0].id;
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, owner);
  await kitchen('POST', '/auth/login', owner);
  [dish, other] = (await riya('GET', `/restaurants/${restaurantId}`)).data.menu;
});

const told = async () => {
  await notificationsSaved();
  const { rows } = await pool.query("SELECT user_id, title, body, url FROM notifications WHERE title LIKE '% is back' ORDER BY user_id");
  return rows;
};

test('customers ask to hear when a sold-out dish is back, and are told once', async () => {
  assert.equal((await riya('PUT', `/favourites/alerts/${dish.id}`)).status, 409, 'not sold out');
  assert.equal((await riya('PUT', '/favourites/alerts/999999')).status, 404);
  assert.equal((await kitchen('PUT', `/favourites/alerts/${dish.id}`)).status, 403, 'customers only');

  assert.equal((await kitchen('PATCH', `/kitchen/items/${dish.id}`, { is_available: false })).status, 204);
  for (const who of [riya, riya, asha]) assert.equal((await who('PUT', `/favourites/alerts/${dish.id}`)).status, 204);
  assert.deepEqual((await riya('GET', '/favourites/alerts')).data, [dish.id]);
  await pool.query("UPDATE users SET status = 'blocked' WHERE id = $1", [ashaId]);

  assert.equal((await kitchen('PATCH', `/kitchen/items/${other.id}`, { is_available: true })).status, 204);
  assert.deepEqual(await told(), [], 'another dish');
  assert.equal((await kitchen('PATCH', `/kitchen/items/${dish.id}`, { is_available: true })).status, 204);
  assert.deepEqual(await told(), [{ user_id: riyaId, title: `${dish.name} is back`, body: 'You can order it again from Forno Rosso.', url: `/restaurants/${restaurantId}` }], 'not blocked customers');
  assert.deepEqual((await riya('GET', '/favourites/alerts')).data, [], 'used up');

  await kitchen('PATCH', `/kitchen/items/${dish.id}`, { is_available: false });
  await kitchen('PATCH', `/kitchen/items/${dish.id}`, { is_available: true });
  assert.equal((await told()).length, 1, 'told once');
});

test('an admin bringing a dish back tells them too, and a customer can cancel', async () => {
  await pool.query('DELETE FROM notifications');
  await admin('PATCH', `/admin/items/${dish.id}`, { is_available: false });
  await riya('PUT', `/favourites/alerts/${dish.id}`);
  assert.equal((await admin('PATCH', `/admin/items/${dish.id}`, { is_available: true })).status, 204);
  assert.equal((await told()).length, 1);

  await admin('PATCH', `/admin/items/${dish.id}`, { is_available: false });
  await riya('PUT', `/favourites/alerts/${dish.id}`);
  assert.equal((await riya('DELETE', `/favourites/alerts/${dish.id}`)).status, 204);
  await admin('PATCH', `/admin/items/${dish.id}`, { is_available: true });
  assert.equal((await told()).length, 1, 'cancelled');
});
