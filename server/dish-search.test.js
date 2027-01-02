import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), guest = browser();
const dishes = async (query) => (await guest('GET', `/restaurants/dishes?${query}`)).data;
const names = async (query) => (await dishes(query)).map((d) => d.name);

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
});

test('dish search finds dishes from every restaurant, with their restaurant', async () => {
  assert.deepEqual(await dishes('q='), []);
  const found = await dishes('q=biryani');
  assert.deepEqual(found.map((d) => d.name).sort(), ['Chicken Dum Biryani', 'Veg Dum Biryani']);
  const [chicken] = found.filter((d) => d.name === 'Chicken Dum Biryani');
  assert.equal(typeof chicken.restaurant_name, 'string');
  assert.ok(chicken.restaurant_id > 0 && chicken.eta_minutes > 0 && chicken.taking_orders === true);
  assert.deepEqual([chicken.tags, chicken.calories], [['spicy', 'dairy'], 780]);
  assert.ok('rating' in chicken && Array.isArray(chicken.sizes));

  assert.deepEqual(await names('q=biryani&veg=1'), ['Veg Dum Biryani']);
  assert.deepEqual((await names('q=pizza')).length, 3, 'by menu section too');
  await pool.query("UPDATE menu_items SET is_available = false WHERE name = 'Veg Dum Biryani'");
  assert.deepEqual(await names('q=biryani'), ['Chicken Dum Biryani'], 'sold out dishes are left out');
  await pool.query("UPDATE menu_items SET is_available = true WHERE name = 'Veg Dum Biryani'");
});

test('tags keep dishes that have them, and allergens drop dishes that contain them', async () => {
  assert.deepEqual((await names('q=bowl&tags=healthy')).sort(), ['Rainbow Buddha Bowl', 'Salmon Poke Bowl']);
  assert.deepEqual(await names('q=bowl&tags=healthy&without=nuts'), ['Salmon Poke Bowl']);
  assert.deepEqual(await names('q=biryani&tags=spicy&without=nuts'), ['Chicken Dum Biryani']);
  assert.deepEqual((await names('q=biryani&tags=made-up&without=nope')).length, 2, 'unknown tags are ignored');
});

test('restaurants and admins tag dishes and give calories', async () => {
  const { rows: [dish] } = await pool.query("SELECT id, restaurant_id FROM menu_items WHERE name = 'Mint Lemonade'");
  const base = { category: 'Drinks', name: 'Mint Lemonade', description: '', price: 99, is_veg: true, is_bestseller: false, is_available: true };
  for (const [change, why] of [[{ tags: ['tasty'] }, 'unknown tag'], [{ tags: ['healthy', 'healthy'] }, 'twice'], [{ tags: 'healthy' }, 'not a list'], [{ calories: 5 }, 'too few'], [{ calories: '120' }, 'not a number']]) {
    assert.equal((await admin('PUT', `/admin/items/${dish.id}`, { ...base, ...change })).status, 400, why);
  }
  assert.equal((await admin('PUT', `/admin/items/${dish.id}`, { ...base, tags: ['nuts', 'healthy'], calories: 140 })).status, 204);
  const saved = (await guest('GET', `/restaurants/${dish.restaurant_id}`)).data.menu.find((d) => d.id === dish.id);
  assert.deepEqual([saved.tags, saved.calories], [['healthy', 'nuts'], 140], 'tags are kept in a set order');
  assert.equal((await admin('PUT', `/admin/items/${dish.id}`, { ...base, is_veg: false, tags: ['jain'] })).status, 400, 'only veg dishes are Jain');
  assert.equal((await admin('PUT', `/admin/items/${dish.id}`, { ...base, tags: ['nuts', 'jain'] })).status, 204);
  assert.deepEqual((await guest('GET', `/restaurants/${dish.restaurant_id}`)).data.menu.find((d) => d.id === dish.id).tags, ['jain', 'nuts']);
  assert.deepEqual(await names('q=lemonade&tags=jain'), ['Mint Lemonade'], 'customers can look for Jain dishes');
  assert.equal((await admin('PUT', `/admin/items/${dish.id}`, base)).status, 204, 'tags and calories are optional');
  const cleared = (await guest('GET', `/restaurants/${dish.restaurant_id}`)).data.menu.find((d) => d.id === dish.id);
  assert.deepEqual([cleared.tags, cleared.calories], [[], null]);
});
