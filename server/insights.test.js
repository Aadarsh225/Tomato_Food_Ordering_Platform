import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), asha = browser(), ben = browser(), kitchen = browser();
const person = { phone: '9876543210', password: 'password1' };
let restaurantId, cart;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  for (const [call, name] of [[asha, 'asha'], [ben, 'ben']]) {
    await call('POST', '/auth/signup', { ...person, name, email: `${name}@example.com`, role: 'customer' });
  }
  const [{ id }] = (await asha('GET', '/restaurants?q=forno')).data;
  restaurantId = id;
  const dish = (await asha('GET', `/restaurants/${id}`)).data.menu.find((d) => !d.sizes?.length && !d.addons?.length);
  cart = { restaurantId: id, items: [{ id: dish.id, quantity: 2 }], paymentMethod: 'cod' };
  await admin('POST', `/admin/restaurants/${id}/login`, { ...person, name: 'Rosa', email: 'rosa@example.com' });
  await kitchen('POST', '/auth/login', { email: 'rosa@example.com', password: 'password1' });
});

/** A delivered order, placed at an India hour on a day this many days ago, with a rating if given. */
async function delivered(call, daysAgo, hour, rating) {
  const addressId = (await call('POST', '/addresses', { label: 'Home', line: '1 Main Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
  const { total } = (await call('POST', '/orders/quote', { ...cart, addressId })).data;
  const { data } = await call('POST', '/orders', { ...cart, addressId, total, requestId: randomBytes(16).toString('hex') });
  assert.ok(data.id, JSON.stringify(data));
  const day = `(now() AT TIME ZONE 'Asia/Kolkata')::date - $2::int`;
  await pool.query(
    `UPDATE orders SET status = 'delivered', created_at = ((${day}) + make_time($3, 15, 0)) AT TIME ZONE 'Asia/Kolkata',
       delivered_at = ((${day}) + make_time(23, 30, 0)) AT TIME ZONE 'Asia/Kolkata' WHERE id = $1`,
    [data.id, daysAgo, hour],
  );
  if (rating) await pool.query(`INSERT INTO reviews (order_id, restaurant_id, rating, created_at) VALUES ($1, $2, $3, now() - $4 * interval '1 day')`, [data.id, restaurantId, rating, daysAgo]);
  return (await pool.query('SELECT subtotal FROM orders WHERE id = $1', [data.id])).rows[0].subtotal;
}

test('a restaurant sees its sales, top dishes, busy hours, ratings and returning customers', async () => {
  await delivered(asha, 10, 13, 3);
  const today = (await delivered(asha, 0, 20, 5)) + (await delivered(ben, 0, 20, 4));
  await delivered(ben, 2, 13);

  const { status, data } = await kitchen('GET', '/kitchen/insights?days=7');
  assert.equal(status, 200);
  assert.equal(data.daily.length, 7);
  assert.deepEqual([data.daily.at(-1).sales, data.daily.at(-1).orders], [today, 2]);
  assert.equal(data.daily.reduce((n, d) => n + d.orders, 0), 3, 'the order 10 days ago is outside');
  assert.equal(data.dishes[0].quantity, 6);
  assert.deepEqual(data.hours, [{ hour: 20, orders: 2 }, { hour: 13, orders: 1 }]);
  assert.deepEqual(data.ratings, { now: 4.5, count: 2, before: 3 });
  assert.deepEqual(data.customers, { total: 2, returning: 2, no_cutlery: 0, orders: 3 }, 'both had ordered before');

  const month = (await kitchen('GET', '/kitchen/insights?days=30')).data;
  assert.equal(month.daily.length, 30);
  assert.deepEqual(month.customers, { total: 2, returning: 2, no_cutlery: 0, orders: 4 });
  assert.deepEqual(month.ratings, { now: 4, count: 3, before: null });

  assert.equal((await kitchen('GET', '/kitchen/insights?days=5')).status, 400);
  assert.equal((await asha('GET', '/kitchen/insights')).status, 403);
});

test('the owner sees how each dish is rated, lowest first; the menu shows a rating from 3 ratings', async () => {
  const menu = async () => (await asha('GET', `/restaurants/${restaurantId}`)).data.menu;
  const dishes = await menu();
  const [pizzaId, pastaId] = ['Margherita', 'Penne Arrabbiata'].map((name) => dishes.find((d) => d.name === name).id);
  const { rows: reviewed } = await pool.query('SELECT order_id, created_at > now() - interval \'7 days\' AS recent FROM reviews WHERE restaurant_id = $1 ORDER BY created_at DESC', [restaurantId]);
  // Two recent ratings for the pizza, one for the pasta, and an old one for the pasta outside 7 days.
  const recent = reviewed.filter((r) => r.recent), old = reviewed.find((r) => !r.recent);
  await pool.query('INSERT INTO dish_ratings (menu_item_id, order_id, rating) VALUES ($1, $2, 5), ($1, $3, 4), ($4, $2, 2), ($4, $5, 5)', [pizzaId, recent[0].order_id, recent[1].order_id, pastaId, old.order_id]);

  const week = (await kitchen('GET', '/kitchen/insights?days=7')).data.dish_ratings;
  assert.deepEqual(week.map((d) => [d.name, d.rating, d.count]), [['Penne Arrabbiata', 2, 1], ['Margherita', 4.5, 2]]);
  const month = (await kitchen('GET', '/kitchen/insights?days=30')).data.dish_ratings;
  assert.deepEqual(month.map((d) => [d.name, d.rating, d.count]), [['Penne Arrabbiata', 3.5, 2], ['Margherita', 4.5, 2]]);

  assert.deepEqual([(await menu()).find((d) => d.id === pizzaId).rating, (await menu()).find((d) => d.id === pizzaId).rating_count], [null, 2], 'two ratings are not shown yet');
  await pool.query('INSERT INTO dish_ratings (menu_item_id, order_id, rating) VALUES ($1, $2, 3)', [pizzaId, old.order_id]);
  assert.deepEqual([(await menu()).find((d) => d.id === pizzaId).rating, (await menu()).find((d) => d.id === pizzaId).rating_count], [4, 3], 'the third one shows it');
});
