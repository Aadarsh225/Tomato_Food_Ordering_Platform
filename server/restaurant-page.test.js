import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const customer = browser(), guest = browser();
let forno, dish, addressId;

async function deliveredOrder(quantity) {
  const items = [{ id: dish.id, quantity }];
  const { data: { total } } = await customer('POST', '/orders/quote', { restaurantId: forno.id, items, addressId });
  const { data: { id } } = await customer('POST', '/orders', { restaurantId: forno.id, items, addressId, total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') });
  await pool.query("UPDATE orders SET status = 'delivered', delivered_at = now() WHERE id = $1", [id]);
  return id;
}

before(async () => {
  await customer('POST', '/auth/signup', { name: 'Riya Das', email: 'riya@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  addressId = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
  forno = (await guest('GET', '/restaurants?q=forno')).data[0];
  dish = (await guest('GET', `/restaurants/${forno.id}`)).data.menu[0];
});

test('dishes show how many were ordered in the last 30 days, leaving out cancelled and old orders', async () => {
  await deliveredOrder(3);
  const cancelled = await deliveredOrder(5);
  await pool.query("UPDATE orders SET status = 'cancelled' WHERE id = $1", [cancelled]);
  const old = await deliveredOrder(7);
  await pool.query("UPDATE orders SET created_at = now() - interval '31 days' WHERE id = $1", [old]);
  const { menu } = (await guest('GET', `/restaurants/${forno.id}`)).data;
  assert.equal(menu.find((m) => m.id === dish.id).ordered_recently, 3);
  assert.equal(menu.find((m) => m.id !== dish.id).ordered_recently, 0);
});

test('the photos tab has review photos, newest first, without hidden reviews', async () => {
  const [first, second, hidden] = [await deliveredOrder(1), await deliveredOrder(1), await deliveredOrder(1)];
  for (const id of [first, second, hidden]) assert.equal((await customer('POST', `/orders/${id}/review`, { rating: 4 })).status, 204);
  await pool.query("UPDATE reviews SET photos = ARRAY['/uploads/a.jpg', '/uploads/b.jpg'], created_at = now() - interval '1 day' WHERE order_id = $1", [first]);
  await pool.query("UPDATE reviews SET photos = ARRAY['/uploads/c.jpg'] WHERE order_id = $1", [second]);
  await pool.query("UPDATE reviews SET photos = ARRAY['/uploads/secret.jpg'], is_hidden = TRUE WHERE order_id = $1", [hidden]);
  assert.deepEqual((await guest('GET', `/restaurants/${forno.id}`)).data.photos, ['/uploads/c.jpg', '/uploads/a.jpg', '/uploads/b.jpg']);
});

test('similar restaurants share a cuisine first, then have a close price', async () => {
  // Spacing and capitals differ from Forno Rosso's "Pizza, Italian".
  const { rows: [other] } = await pool.query("UPDATE restaurants SET cuisines = 'Burgers, italian ' WHERE id = (SELECT max(id) FROM restaurants) RETURNING id");
  const { similar } = (await guest('GET', `/restaurants/${forno.id}`)).data;
  assert.equal(similar.length, 4);
  assert.equal(similar[0].id, other.id);
  assert.equal(similar.some((r) => r.id === forno.id), false);
  assert.ok(similar.every((r) => 'rating' in r && Array.isArray(r.matched_dishes)), 'can be shown as cards');
});
