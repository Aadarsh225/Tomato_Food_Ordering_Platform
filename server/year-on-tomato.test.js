import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const customer = browser();
const ids = [];

async function order(name, dish, quantity) {
  const [{ id: restaurantId }] = (await customer('GET', `/restaurants?q=${name}`)).data;
  const item = (await customer('GET', `/restaurants/${restaurantId}`)).data.menu.find((d) => d.name === dish);
  const cart = { restaurantId, addressId: ids.address, items: [{ id: item.id, quantity }] };
  const { total } = (await customer('POST', '/orders/quote', cart)).data;
  const { data } = await customer('POST', '/orders', { ...cart, total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') });
  ids.push(data.id);
  return data.id;
}

before(async () => {
  await customer('POST', '/auth/signup', { name: 'Riya Das', email: 'riya@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  ids.address = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
  await order('forno', 'Penne Arrabbiata', 1);
  await order('forno', 'Penne Arrabbiata', 2);
  await order('forno', 'Penne Arrabbiata', 1);
  await order('forno', 'Penne Arrabbiata', 1);
});

test('a customer sees their year: delivered orders only, by India time', async () => {
  const [a, b, cancelled, lastYear] = ids;
  await pool.query(`UPDATE orders SET status = 'delivered', delivered_at = now() WHERE id = ANY($1)`, [[a, b, lastYear]]);
  await pool.query(`UPDATE orders SET status = 'cancelled' WHERE id = $1`, [cancelled]);
  // 31 Dec 19:00 UTC is already 1 Jan in India, so it counts for 2031, not 2030.
  await pool.query(`UPDATE orders SET created_at = '2030-03-01T12:00:00Z' WHERE id = ANY($1)`, [[a, b, cancelled]]);
  await pool.query(`UPDATE orders SET created_at = '2030-12-31T19:00:00Z' WHERE id = $1`, [lastYear]);
  await pool.query('UPDATE orders SET deal_discount = 40, discount = 10, gold_saved = 5, wallet_used = 100 WHERE id = $1', [a]);
  const { rows: [sums] } = await pool.query('SELECT sum(total + wallet_used)::int AS spent FROM orders WHERE id = ANY($1)', [[a, b]]);

  const { status, data } = await customer('GET', '/account/year?year=2030');
  assert.equal(status, 200);
  assert.deepEqual(
    [data.year, data.orders, data.spent, data.saved, data.places, data.top_restaurant.name, data.top_restaurant.orders, data.top_dish.name, data.top_dish.times],
    [2030, 2, sums.spent, 55, 1, 'Forno Rosso', 2, 'Penne Arrabbiata', 3],
  );
  assert.equal((await customer('GET', '/account/year?year=2031')).data.orders, 1);

  const empty = (await customer('GET', '/account/year?year=2029')).data;
  assert.deepEqual([empty.orders, empty.spent, empty.top_restaurant, empty.top_dish], [0, 0, null, null]);
  assert.equal((await customer('GET', '/account/year?year=nonsense')).data.year, Number(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 4)));
  assert.equal((await browser()('GET', '/account/year')).status, 403);
});
