import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { notificationsSaved } from './live.js';

const admin = browser(), owner = browser(), staff = browser(), other = browser(), customer = browser();
let orderId, customerId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  const [forno, another] = [(await customer('GET', '/restaurants?q=forno')).data[0].id, (await customer('GET', '/restaurants?q=dum')).data[0].id];
  await admin('POST', `/admin/restaurants/${forno}/login`, { name: 'Rosa', email: 'rosa@example.com', phone: '9876543211', password: 'password1' });
  await admin('POST', `/admin/restaurants/${another}/login`, { name: 'Dev', email: 'dev@example.com', phone: '9876543214', password: 'password1' });
  await owner('POST', '/auth/login', { email: 'rosa@example.com', password: 'password1' });
  await other('POST', '/auth/login', { email: 'dev@example.com', password: 'password1' });
  await owner('POST', '/kitchen/staff', { name: 'Sam', email: 'sam@example.com', phone: '9876543212', password: 'password1' });
  await staff('POST', '/auth/login', { email: 'sam@example.com', password: 'password1' });
  await customer('POST', '/auth/signup', { name: 'Riya', email: 'riya@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  ({ rows: [{ id: customerId }] } = await pool.query("SELECT id FROM users WHERE email = 'riya@example.com'"));
  ({ rows: [{ id: orderId }] } = await pool.query(
    `INSERT INTO orders (customer_id, restaurant_id, address, area, payment_method, subtotal, delivery_fee, tax, total, delivery_code, request_id, status)
     VALUES ($1, $2, '12 Temple Road', 'Patia', 'cod', 300, 35, 0, 335, '1234', $3, 'preparing') RETURNING id`,
    [customerId, forno, randomBytes(16).toString('hex')],
  ));
});

const note = (text, who = owner) => who('POST', `/kitchen/orders/${orderId}/notes`, { text });

test('the kitchen sends the customer up to 3 notes about an order on its way', async () => {
  assert.equal((await note('Hi')).data.error, 'Enter a note.');
  assert.equal((await note('We are out of Coke, sending Sprite instead', other)).status, 404, 'another restaurant');
  assert.equal((await note('We are out of Coke, sending Sprite instead')).status, 204);
  assert.equal((await note('Packed with extra napkins', staff)).status, 204, 'staff may send them');

  const { data: order } = await customer('GET', `/orders/${orderId}`);
  assert.deepEqual(order.kitchen_notes.map((n) => n.text), ['We are out of Coke, sending Sprite instead', 'Packed with extra napkins']);
  assert.equal((await owner('GET', '/kitchen')).data.orders.find((o) => o.id === orderId).kitchen_notes.length, 2);
  await notificationsSaved();
  const { rows } = await pool.query('SELECT title, body, url FROM notifications WHERE user_id = $1 ORDER BY id', [customerId]);
  assert.deepEqual(rows[0], { title: `A note from Forno Rosso about order #${orderId}`, body: 'We are out of Coke, sending Sprite instead', url: `/orders/${orderId}` });

  assert.equal((await note('On its way soon')).status, 204);
  assert.match((await note('One note too many')).data.error, /^You can send up to 3 notes about an order/);
  const log = (await owner('GET', '/kitchen/activity')).data;
  assert.ok(log.some((a) => a.action === `Sent a note about order #${orderId}: Packed with extra napkins`), JSON.stringify(log));
});

test('no notes once the order is delivered', async () => {
  await pool.query("UPDATE orders SET status = 'delivered' WHERE id = $1", [orderId]);
  await pool.query('DELETE FROM kitchen_notes');
  assert.equal((await note('Thanks for ordering')).status, 409);
});
