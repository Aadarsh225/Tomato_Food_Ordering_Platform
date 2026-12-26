import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), customer = browser();
let restaurantId, dish, orderId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { name: 'Riya', email: 'c@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  dish = (await customer('GET', `/restaurants/${restaurantId}`)).data.menu.find((d) => !d.sizes.length && !d.addons.length && !d.combo_of);
  const [{ id: customerId }] = (await pool.query("SELECT id FROM users WHERE email = 'c@example.com'")).rows;
  ({ rows: [{ id: orderId }] } = await pool.query(
    `INSERT INTO orders (customer_id, restaurant_id, address, area, payment_method, subtotal, delivery_fee, tax, total, delivery_code, request_id, status, delivered_at)
     VALUES ($1, $2, '12 Temple Road', 'Patia', 'cod', $3, 35, 0, $3 + 35, '1234', $4, 'delivered', now()) RETURNING id`,
    [customerId, restaurantId, dish.price, randomBytes(16).toString('hex')],
  ));
  await pool.query('INSERT INTO order_items (order_id, menu_item_id, name, price, quantity, is_veg) VALUES ($1, $2, $3, $4, 1, $5)', [orderId, dish.id, dish.name, dish.price, dish.is_veg]);
});

const edit = (changes) => admin('PUT', `/admin/items/${dish.id}`, { ...dish, ...changes });

test('a new price is logged for admins, and ordering again says what costs more now', async () => {
  assert.deepEqual((await customer('GET', `/orders/${orderId}/again`)).data.dearer, []);
  assert.equal((await edit({ description: 'Now with basil' })).status, 204);
  assert.deepEqual((await admin('GET', `/admin/restaurants/${restaurantId}/price-changes`)).data, [], 'only price changes are logged');

  assert.equal((await edit({ price: dish.price + 20 })).status, 204);
  const [change] = (await admin('GET', `/admin/restaurants/${restaurantId}/price-changes`)).data;
  assert.deepEqual([change.name, change.old_price, change.new_price], [dish.name, dish.price, dish.price + 20]);
  assert.equal((await customer('GET', `/admin/restaurants/${restaurantId}/price-changes`)).status, 403);

  const again = (await customer('GET', `/orders/${orderId}/again`)).data;
  assert.deepEqual(again.dearer, [{ name: dish.name, was: dish.price, now: dish.price + 20 }]);
  assert.equal(again.items[0].price, dish.price + 20, "the cart gets today's price");
});
