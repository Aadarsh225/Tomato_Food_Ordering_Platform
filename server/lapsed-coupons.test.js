import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { notificationsSaved } from './live.js';

const admin = browser(), support = browser();
const ids = {};
let restaurantId, otherRestaurant;

async function customer(name, lastOrderDaysAgo, restaurant = restaurantId) {
  const who = browser();
  ids[name] = (await who('POST', '/auth/signup', { name, email: `${name}@example.com`, phone: '9876543210', password: 'password1', role: 'customer' })).data.id;
  if (lastOrderDaysAgo === null) return;
  await pool.query(
    `INSERT INTO orders (customer_id, restaurant_id, address, area, lat, lng, payment_method, subtotal, delivery_fee, tax, total, delivery_code, request_id, status, delivered_at)
     VALUES ($1, $2, '12 Temple Road', 'Patia', 20.35, 85.82, 'cod', 300, 35, 0, 335, '1234', $3, 'delivered', now() - make_interval(days => $4))`,
    [ids[name], restaurant, randomBytes(16).toString('hex'), lastOrderDaysAgo],
  );
}

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  const list = (await admin('GET', '/restaurants')).data;
  restaurantId = list.find((r) => r.name === 'Forno Rosso').id;
  otherRestaurant = list.find((r) => r.name !== 'Forno Rosso').id;
  await customer('away', 45);
  await customer('recent', 5);
  await customer('never', null);
  await customer('elsewhere', 45, otherRestaurant);
  await customer('blocked', 45);
  await pool.query("UPDATE users SET status = 'blocked' WHERE id = $1", [ids.blocked]);
  await admin('POST', '/admin/coupons', { code: 'MISSYOU', percent_off: 20, max_discount: 100, min_order: 0 });
  await admin('POST', '/admin/coupons', { code: 'ROSSO', percent_off: 10, max_discount: 50, min_order: 0, restaurant_id: restaurantId });
  const team = { name: 'Sam Support', email: 'sam@example.com', phone: '9876543219', password: 'password1', role: 'support' };
  await admin('POST', '/admin/team', team);
  await support('POST', '/auth/login', team);
});

const send = (code, days, who = admin) => who('POST', `/admin/coupons/${code}/send-lapsed`, { days });
const told = async (code) => {
  await notificationsSaved();
  const { rows } = await pool.query('SELECT user_id FROM notifications WHERE title = $1 ORDER BY user_id', [`We miss you! Here is ${code}`]);
  return rows.map((r) => r.user_id);
};

test('a coupon goes once to customers who have not ordered for a while', async () => {
  for (const days of [7, '30', undefined]) assert.equal((await send('MISSYOU', days)).status, 400, String(days));
  assert.equal((await send('NOPE', 30)).status, 404);
  assert.equal((await send('MISSYOU', 30, support)).status, 403, 'admins only');

  assert.deepEqual((await send('MISSYOU', 60)).data, { sent: 0 }, 'nobody has been away 60 days');
  assert.deepEqual((await send('MISSYOU', 30)).data, { sent: 2 });
  assert.deepEqual(await told('MISSYOU'), [ids.away, ids.elsewhere].sort((a, b) => a - b), 'not recent, new or blocked customers');
  assert.deepEqual((await send('MISSYOU', 30)).data, { sent: 0 }, 'once each');
  assert.equal((await admin('GET', '/admin/coupons')).data.find((c) => c.code === 'MISSYOU').sent, 2);

  assert.deepEqual((await send('ROSSO', 30)).data, { sent: 1 }, "a restaurant's coupon goes to its own past customers");
  const { rows: [n] } = await pool.query("SELECT body, url FROM notifications WHERE title = 'We miss you! Here is ROSSO'");
  assert.deepEqual(n, { body: '10% off up to ₹50 at Forno Rosso. Enter ROSSO at checkout.', url: `/restaurants/${restaurantId}` });

  await admin('PATCH', '/admin/coupons/ROSSO', { is_active: false });
  assert.equal((await send('ROSSO', 30)).status, 409, 'not while it is off');
});
