import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { sendNotifications } from './notify.js';

const admin = browser(), owner = browser(), staff = browser(), otherOwner = browser(), customer = browser();
const rosa = { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' };
const cook = { name: 'Deepak Cook', email: 'deepak@example.com', phone: '9876543214', password: 'password1' };
let restaurantId, staffId, dish;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  const [{ id: otherId }] = (await customer('GET', '/restaurants?q=smash')).data;
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, rosa);
  await owner('POST', '/auth/login', rosa);
  await admin('POST', `/admin/restaurants/${otherId}/login`, { name: 'Other Owner', email: 'other@example.com', phone: '9876543215', password: 'password1' });
  await otherOwner('POST', '/auth/login', { email: 'other@example.com', password: 'password1' });
  dish = (await customer('GET', `/restaurants/${restaurantId}`)).data.menu.find((d) => d.name === 'Penne Arrabbiata');
});

test('the owner adds a staff login, which only the owner can do', async () => {
  assert.equal((await owner('POST', '/kitchen/staff', { ...cook, phone: '1' })).status, 400);
  const added = await owner('POST', '/kitchen/staff', cook);
  assert.equal(added.status, 201);
  staffId = added.data.id;
  assert.equal((await owner('POST', '/kitchen/staff', cook)).status, 409, 'the email is taken');
  const me = (await staff('POST', '/auth/login', cook)).data;
  assert.deepEqual([me.role, me.restaurant_id], ['restaurant', restaurantId]);
  assert.equal((await staff('POST', '/kitchen/staff', { ...cook, email: 'x@example.com' })).status, 403, 'staff cannot add staff');
  assert.deepEqual((await owner('GET', '/kitchen/staff')).data.map((p) => p.name), ['Deepak Cook']);
  assert.deepEqual((await otherOwner('GET', '/kitchen/staff')).data, [], 'another restaurant sees none of them');
  assert.equal((await otherOwner('PATCH', `/kitchen/staff/${staffId}`, { status: 'blocked' })).status, 404);
});

test('staff work orders and sold-out switches, but not money, settings or the menu', async () => {
  const home = (await staff('GET', '/kitchen')).data;
  assert.equal(home.restaurant.id, restaurantId);
  assert.deepEqual([home.isOwner, 'sales' in home.today], [false, false], 'no sales figure');
  assert.equal('sales' in (await owner('GET', '/kitchen')).data.today, true);
  assert.equal((await staff('PUT', '/kitchen/busy', { minutes: 10 })).status, 204);
  assert.equal((await staff('PATCH', `/kitchen/items/${dish.id}`, { is_available: false })).status, 204);
  assert.equal((await staff('PATCH', `/kitchen/items/${dish.id}`, { is_available: true })).status, 204);
  for (const path of ['/kitchen/history', '/kitchen/menu', '/kitchen/bookings']) assert.equal((await staff('GET', path)).status, 200, path);
  const refused = [['GET', '/kitchen/payouts'], ['GET', '/kitchen/insights'], ['GET', '/kitchen/bills'], ['GET', '/kitchen/reviews'], ['GET', '/kitchen/sponsored'],
    ['PUT', '/kitchen/hours', { opens_at: '09:00', closes_at: '22:00' }], ['PUT', '/kitchen/open', { is_open: false }], ['PUT', '/kitchen/deal', {}],
    ['PUT', `/kitchen/items/${dish.id}`, {}], ['DELETE', `/kitchen/items/${dish.id}`], ['POST', '/kitchen/items', {}], ['PUT', '/kitchen/closed-dates', { dates: [] }]];
  for (const [method, path, body] of refused) assert.equal((await staff(method, path, body)).status, 403, `${method} ${path}`);
});

test('staff hear about new orders and run them; blocking logs them out', async () => {
  const address = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data;
  const cart = { restaurantId, items: [{ id: dish.id, quantity: 1 }], addressId: address.id };
  const { total } = (await customer('POST', '/orders/quote', cart)).data;
  const { id } = (await customer('POST', '/orders', { ...cart, total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') })).data;
  await sendNotifications();
  let told = [];
  for (let i = 0; i < 50 && told.length < 2; i++) {
    told = (await pool.query("SELECT user_id FROM notifications WHERE title = $1 ORDER BY user_id", [`New order #${id}`])).rows.map((r) => r.user_id);
    if (told.length < 2) await new Promise((r) => setTimeout(r, 20));
  }
  assert.ok(told.includes(staffId) && told.length === 2, `owner and staff told: ${told}`);
  assert.equal((await staff('POST', `/kitchen/orders/${id}/accept`, { minutes: 15 })).status, 204);

  assert.equal((await owner('PATCH', `/kitchen/staff/${staffId}`, { status: 'blocked' })).status, 204);
  assert.equal((await staff('GET', '/kitchen')).status, 401);
  assert.equal((await staff('POST', '/auth/login', cook)).status, 403);
});
