import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const guest = browser(), customer = browser();
let addressId;

before(async () => {
  await customer('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  addressId = (await customer('POST', '/addresses', { label: 'Home', line: '1 Main Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
});

/** A delivered order of one dish, this many days ago. */
async function delivered(dish, daysAgo = 0) {
  const cart = { restaurantId: dish.restaurant_id, items: [{ id: dish.id, quantity: 1, ...(dish.size && { size: dish.size }) }], addressId, paymentMethod: 'cod' };
  const { total } = (await customer('POST', '/orders/quote', cart)).data;
  const { data: { id } } = await customer('POST', '/orders', { ...cart, total, requestId: randomBytes(16).toString('hex') });
  await pool.query(`UPDATE orders SET status = 'delivered', delivered_at = now() - $2 * interval '1 day' WHERE id = $1`, [id, daysAgo]);
}
const dishIn = async (category) => (await pool.query(
  "SELECT id, restaurant_id, sizes->0->>'name' AS size FROM menu_items WHERE category = $1 AND is_available ORDER BY id LIMIT 1", [category],
)).rows[0];

test('home page rows follow what the customer ordered, what is popular this week and who is new', async () => {
  assert.deepEqual((await guest('GET', '/restaurants/picks')).data, { because: null, trending: [], new: [] });

  const biryani = await dishIn('Biryani');
  const pizza = await dishIn('Pizza');
  const mains = await dishIn('Mains');
  await delivered(biryani);
  await delivered(biryani, 1);
  await delivered(pizza);
  await delivered(mains, 0);
  await delivered(mains, 0);
  await delivered(mains, 0);
  await delivered(pizza, 120);

  const picks = (await customer('GET', '/restaurants/picks')).data;
  const servers = (await pool.query("SELECT DISTINCT restaurant_id FROM menu_items WHERE category = 'Biryani' ORDER BY 1")).rows.map((r) => r.restaurant_id);
  assert.deepEqual(picks.because, { food: 'Biryani', ids: servers }, 'Mains says nothing about the food, so it is skipped');
  assert.ok(servers.includes(biryani.restaurant_id));
  // Mains three times, Biryani twice, Pizza once this week; the Pizza order 120 days ago counts for neither.
  const expected = [mains.restaurant_id, biryani.restaurant_id, pizza.restaurant_id];
  assert.equal(new Set(expected).size, 3);
  assert.deepEqual(picks.trending, expected);
  assert.equal((await guest('GET', '/restaurants/picks')).data.because, null, 'only for the customer');

  // Restaurants added after launch are new for 30 days.
  await pool.query("UPDATE restaurants SET created_at = now() - interval '60 days'");
  await pool.query("UPDATE restaurants SET created_at = now() - interval '2 days' WHERE id = $1", [pizza.restaurant_id]);
  await pool.query("UPDATE restaurants SET created_at = now() - interval '40 days' WHERE id = $1", [biryani.restaurant_id]);
  assert.deepEqual((await guest('GET', '/restaurants/picks')).data.new, [pizza.restaurant_id]);
});
