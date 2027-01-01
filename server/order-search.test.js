import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const riya = browser(), omar = browser();
const ids = {};

before(async () => {
  const signup = async (who, name, phone) => (await who('POST', '/auth/signup', { name, email: `${phone}@example.com`, phone, password: 'password1', role: 'customer' })).data.id;
  const [r, o] = [await signup(riya, 'Riya', '9876543210'), await signup(omar, 'Omar', '9876543213')];
  const place = async (customer, restaurant, dish) => {
    const { rows: [{ id }] } = await pool.query(
      `INSERT INTO orders (customer_id, restaurant_id, address, area, payment_method, subtotal, delivery_fee, tax, total, delivery_code, request_id, status)
       SELECT $1, id, '12 Temple Road', 'Patia', 'cod', 300, 0, 0, 300, '1234', $3, 'delivered' FROM restaurants WHERE name = $2 RETURNING id`,
      [customer, restaurant, randomBytes(16).toString('hex')],
    );
    await pool.query('INSERT INTO order_items (order_id, name, price, quantity, is_veg) VALUES ($1, $2, 300, 1, TRUE)', [id, dish]);
    return id;
  };
  ids.pizza = await place(r, 'Forno Rosso', 'Margherita (Large)');
  ids.biryani = await place(r, 'Dum & Degchi', 'Veg Biryani');
  ids.omars = await place(o, 'Forno Rosso', 'Margherita (Large)');
});

const found = async (q) => (await riya('GET', `/orders?q=${encodeURIComponent(q)}`)).data.map((o) => o.id);

test('a customer finds past orders by restaurant, dish or order number', async () => {
  assert.deepEqual(await found('forno'), [ids.pizza], 'by restaurant, only their own');
  assert.deepEqual(await found('  MARGHERITA '), [ids.pizza], 'by dish, any case');
  assert.deepEqual(await found(`#${ids.biryani}`), [ids.biryani], 'by order number');
  assert.deepEqual(await found('%'), [], 'not a wildcard');
  assert.deepEqual(await found(''), [ids.biryani, ids.pizza], 'everything when empty');
});
