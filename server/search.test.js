import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browser, pool } from './test-app.js';

const call = browser();
const suggest = async (q, veg = false) => (await call('GET', `/restaurants/suggest?q=${encodeURIComponent(q)}${veg ? '&veg=1' : ''}`)).data;
const pairs = (list) => list.map((s) => [s.kind, s.name]);

test('suggestions find dishes, restaurants and cuisines, those starting with the words first', async () => {
  const biryani = await suggest('BIRYANI');
  assert.deepEqual(pairs(biryani), [['cuisine', 'Biryani'], ['dish', 'Veg Dum Biryani'], ['dish', 'Chicken Dum Biryani']]);
  assert.equal(biryani[1].detail, 'Dum & Degchi');
  const forno = (await suggest('forno'))[0];
  assert.deepEqual([forno.kind, forno.name, typeof forno.restaurant_id, forno.detail], ['restaurant', 'Forno Rosso', 'number', 'Saheed Nagar']);
  assert.deepEqual(await suggest('no such food'), []);
  assert.ok((await suggest('a')).length <= 8);
});

test('veg mode leaves out non-veg dishes and places with nothing veg', async () => {
  assert.deepEqual(pairs(await suggest('chicken', true)), []);
  assert.deepEqual(pairs(await suggest('biryani', true)), [['cuisine', 'Biryani'], ['dish', 'Veg Dum Biryani']]);
  const veg = (await call('GET', '/restaurants?q=chicken&veg=1')).data;
  assert.ok(veg.every((r) => r.matched_dishes.length === 0), 'only places whose own name or cuisine matches');
  const { rows: [{ id }] } = await pool.query("INSERT INTO restaurants (name, cuisines, area, image, eta_minutes, cost_for_two) VALUES ('Only Meat', 'Grill', 'Patia', '/images/tikka.jpg', 30, 400) RETURNING id");
  await pool.query("INSERT INTO menu_items (restaurant_id, category, name, description, price, is_veg) VALUES ($1, 'Grill', 'Mutton Chops', 'Charred', 399, FALSE)", [id]);
  try {
    assert.ok((await call('GET', '/restaurants')).data.some((r) => r.id === id));
    assert.ok(!(await call('GET', '/restaurants?veg=1')).data.some((r) => r.id === id));
    assert.deepEqual(await suggest('only meat', true), []);
    const foods = async (veg) => (await call('GET', `/restaurants/foods${veg ? '?veg=1' : ''}`)).data.map((f) => f.name);
    assert.ok((await foods(false)).includes('Kebabs'));
    assert.ok(!(await foods(true)).includes('Kebabs'), 'the kebabs section has only chicken');
  } finally {
    await pool.query('DELETE FROM restaurants WHERE id = $1', [id]);
  }
});

test('popular searches are the dishes ordered most lately, then bestsellers', async () => {
  const popular = await suggest('');
  assert.ok(popular.length > 0 && popular.length <= 6);
  assert.ok(popular.every((s) => s.kind === 'popular'));
  const { rows: [order] } = await pool.query(
    `INSERT INTO orders (customer_id, restaurant_id, status, address, area, payment_method, subtotal, delivery_fee, tax, total, delivery_code)
     VALUES ((SELECT id FROM users WHERE role = 'admin' LIMIT 1), 4, 'delivered', 'x', 'Patia', 'cod', 100, 0, 5, 105, '1234') RETURNING id`,
  );
  await pool.query("INSERT INTO order_items (order_id, name, price, quantity, is_veg) VALUES ($1, 'Coffee', 49, 9, TRUE)", [order.id]);
  try {
    assert.equal((await suggest(''))[0].name, 'Coffee');
    assert.ok(!(await suggest('', true)).some((s) => /chicken/i.test(s.name)));
  } finally {
    await pool.query('DELETE FROM orders WHERE id = $1', [order.id]);
  }
});
