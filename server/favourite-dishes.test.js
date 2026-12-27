import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const customer = browser(), agent = browser();
let dishes;

before(async () => {
  await customer('POST', '/auth/signup', { name: 'Riya', email: 'c@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  await agent('POST', '/auth/signup', { name: 'Sonu', email: 'a@example.com', phone: '9876543211', password: 'password1', role: 'agent', vehicle: 'Scooter' });
  const [{ id }] = (await customer('GET', '/restaurants?q=forno')).data;
  dishes = (await customer('GET', `/restaurants/${id}`)).data.menu;
});

const mine = async () => (await customer('GET', '/favourites/dishes')).data;

test('a customer keeps favourite dishes, newest first, ready for the cart', async () => {
  assert.deepEqual(await mine(), []);
  assert.equal((await customer('PUT', `/favourites/dishes/${dishes[0].id}`)).status, 204);
  assert.equal((await customer('PUT', `/favourites/dishes/${dishes[1].id}`)).status, 204);
  assert.equal((await customer('PUT', `/favourites/dishes/${dishes[1].id}`)).status, 204, 'twice is fine');
  assert.equal((await customer('PUT', '/favourites/dishes/99999')).status, 404);
  assert.equal((await agent('GET', '/favourites/dishes')).status, 403, 'customers only');

  const list = await mine();
  assert.deepEqual(list.map((d) => d.id), [dishes[1].id, dishes[0].id]);
  assert.equal(list[0].restaurant_name, 'Forno Rosso');
  for (const key of ['price', 'is_veg', 'sizes', 'taking_orders', 'is_available']) assert.ok(key in list[0], key);

  assert.equal((await customer('DELETE', `/favourites/dishes/${dishes[1].id}`)).status, 204);
  assert.deepEqual((await mine()).map((d) => d.id), [dishes[0].id]);
  assert.deepEqual((await customer('GET', '/account/data')).data.favourite_dishes?.map((d) => d.dish), [dishes[0].name]);
});

test('a customer can keep up to 50', async () => {
  const [{ id: userId }] = (await pool.query("SELECT id FROM users WHERE email = 'c@example.com'")).rows;
  await pool.query("INSERT INTO menu_items (restaurant_id, category, name, price, is_veg) SELECT 1, 'Extras', 'Extra dish ' || n, 99, true FROM generate_series(1, 15) n");
  await pool.query(
    `INSERT INTO favourite_dishes (user_id, menu_item_id) SELECT $1, id FROM menu_items WHERE id <> $2 ORDER BY id LIMIT 49`,
    [userId, dishes[0].id],
  );
  assert.equal((await mine()).length, 50);
  const [{ id: spare }] = (await pool.query('SELECT id FROM menu_items WHERE id NOT IN (SELECT menu_item_id FROM favourite_dishes) LIMIT 1')).rows;
  const full = await customer('PUT', `/favourites/dishes/${spare}`);
  assert.equal(full.status, 409);
  assert.equal((await customer('PUT', `/favourites/dishes/${dishes[0].id}`)).status, 204, 'one already kept is still fine');
});
