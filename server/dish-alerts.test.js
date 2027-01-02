import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { notificationsSaved } from './live.js';
import { bringBackDishes } from './dispatch.js';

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

test('a dish sold out for a few hours comes back by itself, and fans are told', async () => {
  await pool.query('DELETE FROM notifications');
  const backAt = async () => (await pool.query('SELECT is_available, back_at FROM menu_items WHERE id = $1', [dish.id])).rows[0];
  for (const body of [{ is_available: false, hours: 3 }, { is_available: false, hours: '2' }, { is_available: true, hours: 2 }]) {
    assert.equal((await kitchen('PATCH', `/kitchen/items/${dish.id}`, body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await kitchen('PATCH', `/kitchen/items/${dish.id}`, { is_available: false, hours: 2 })).status, 204);
  const soldOut = await backAt();
  assert.equal(soldOut.is_available, false);
  assert.ok(Math.abs(soldOut.back_at - Date.now() - 2 * 3600_000) < 60_000, 'back in 2 hours');
  assert.ok((await riya('GET', `/restaurants/${restaurantId}`)).data.menu.find((d) => d.id === dish.id).back_at, 'customers see when');
  await riya('PUT', `/favourites/alerts/${dish.id}`);

  assert.equal(await bringBackDishes(), 0, 'not yet');
  await pool.query("UPDATE menu_items SET back_at = now() - interval '1 second' WHERE id = $1", [dish.id]);
  assert.equal(await bringBackDishes(), 1);
  assert.deepEqual(await backAt(), { is_available: true, back_at: null });
  assert.equal((await told()).length, 1, 'the customer who asked is told');

  await kitchen('PATCH', `/kitchen/items/${dish.id}`, { is_available: false, hours: 1 });
  await kitchen('PATCH', `/kitchen/items/${dish.id}`, { is_available: true });
  assert.equal((await backAt()).back_at, null, 'made available by hand');
  await kitchen('PATCH', `/kitchen/items/${dish.id}`, { is_available: false });
  assert.equal((await backAt()).back_at, null, 'sold out until someone changes it');
  await kitchen('PATCH', `/kitchen/items/${dish.id}`, { is_available: true });
});
