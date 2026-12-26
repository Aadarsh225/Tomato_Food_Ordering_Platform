import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), owner = browser(), staff = browser(), customer = browser();
let restaurantId, dish, otherDish;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  const rosa = { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' };
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, rosa);
  await owner('POST', '/auth/login', rosa);
  const cook = { name: 'Cook', email: 'cook@example.com', phone: '9876543212', password: 'password1' };
  await owner('POST', '/kitchen/staff', cook);
  await staff('POST', '/auth/login', cook);
  dish = (await customer('GET', `/restaurants/${restaurantId}`)).data.menu[1].id;
  [{ id: otherDish }] = (await pool.query('SELECT id FROM menu_items WHERE restaurant_id <> $1 LIMIT 1', [restaurantId])).rows;
});

const special = async () => (await customer('GET', `/restaurants/${restaurantId}`)).data.special_id;

test("the owner picks today's special, which ends at midnight", async () => {
  assert.equal(await special(), null);
  assert.equal((await staff('PUT', '/kitchen/special', { id: dish })).status, 403, 'only the owner');
  assert.equal((await owner('PUT', '/kitchen/special', { id: otherDish })).status, 404, "another restaurant's dish");
  assert.equal((await owner('PUT', '/kitchen/special', { id: 'soup' })).status, 400);
  assert.equal((await owner('PUT', '/kitchen/special', { id: dish })).status, 204);
  assert.equal(await special(), dish);
  assert.equal((await owner('GET', '/kitchen/menu')).data.special_id, dish);

  await pool.query("UPDATE restaurants SET special_on = special_on - 1 WHERE id = $1", [restaurantId]);
  assert.equal(await special(), null, "yesterday's special is over");

  await owner('PUT', '/kitchen/special', { id: dish });
  assert.equal((await owner('PUT', '/kitchen/special', { id: null })).status, 204);
  assert.equal(await special(), null, 'cleared');
});
