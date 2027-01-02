import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, beforeEach, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { notificationsSaved } from './live.js';

const admin = browser(), customer = browser(), agent = browser(), kitchen = browser(), otherKitchen = browser();
const owner = { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' };
let restaurantId, otherId, items, addressId, agentId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  const person = { name: 'Asha Private', phone: '9876543210', password: 'password1' };
  await customer('POST', '/auth/signup', { ...person, email: 'c@example.com', role: 'customer' });
  agentId = (await agent('POST', '/auth/signup', { ...person, name: 'Ravi', email: 'a@example.com', role: 'agent', vehicle: 'Scooter' })).data.id;
  await admin('PATCH', `/admin/agents/${agentId}`, { status: 'active' });
  await agent('PUT', '/agent/online', { online: true });
  addressId = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
  const { data } = await customer('GET', '/restaurants');
  restaurantId = data.find((r) => r.name.startsWith('Forno')).id;
  otherId = data.find((r) => r.id !== restaurantId).id;
  items = [{ id: (await customer('GET', `/restaurants/${restaurantId}`)).data.menu[0].id, quantity: 2 }];

  const path = `/admin/restaurants/${restaurantId}/login`;
  assert.equal((await admin('GET', path)).data, null);
  const created = await admin('POST', path, owner);
  assert.equal(created.status, 201);
  assert.deepEqual(Object.keys(created.data).sort(), ['email', 'id', 'name', 'phone']);
  assert.equal((await admin('POST', path, { ...owner, email: 'two@example.com' })).status, 409, 'one login each');
  assert.equal((await admin('POST', `/admin/restaurants/${otherId}/login`, owner)).status, 409, 'email in use');
  assert.equal((await admin('POST', '/admin/restaurants/99999/login', { ...owner, email: 'x@example.com' })).status, 404);
  assert.equal((await admin('POST', `/admin/restaurants/${otherId}/login`, { ...owner, email: 'other@example.com' })).status, 201);
  assert.equal((await kitchen('POST', '/auth/login', owner)).data.role, 'restaurant');
  await otherKitchen('POST', '/auth/login', { ...owner, email: 'other@example.com' });
});

beforeEach(() => pool.query('DELETE FROM orders'));

async function place(paymentMethod = 'cod') {
  const { data: { total } } = await customer('POST', '/orders/quote', { restaurantId, items, addressId });
  const { status, data } = await customer('POST', '/orders', { restaurantId, items, addressId, total, paymentMethod, requestId: randomBytes(16).toString('hex') });
  assert.equal(status, 201);
  return data.id;
}
const act = async (id, action, body, call = kitchen) => (await call('POST', `/kitchen/orders/${id}/${action}`, body)).status;
const seen = async (call = kitchen) => (await call('GET', '/kitchen')).data.orders;
const row = async (id) => (await pool.query('SELECT *, round(extract(epoch FROM ready_by - now()) / 60)::int AS minutes_left FROM orders WHERE id = $1', [id])).rows[0];

test('sign-up cannot create a restaurant account', async () => {
  assert.equal((await browser()('POST', '/auth/signup', { ...owner, email: 'n@example.com', role: 'restaurant' })).status, 400);
});

test('a restaurant accepts, cooks and finishes its own order', async () => {
  const id = await place();
  for (const minutes of [4, 91, 10.5, '20', undefined]) assert.equal(await act(id, 'accept', { minutes }), 400);
  assert.equal(await act(id, 'ready'), 409);
  assert.equal(await act(id, 'accept', { minutes: 20 }), 204);
  let order = await row(id);
  assert.deepEqual([order.status, order.offered_to, order.minutes_left], ['preparing', agentId, 20]);
  assert.equal(await act(id, 'accept', { minutes: 20 }), 409, 'only once');
  assert.ok((await customer('GET', `/orders/${id}`)).data.ready_by);
  assert.ok((await agent('GET', '/agent')).data.offers[0].ready_by);

  assert.equal(await act(id, 'more-time', { minutes: 10 }), 204);
  assert.equal((await row(id)).minutes_left, 30);
  await pool.query("UPDATE orders SET ready_by = now() - interval '8 minutes' WHERE id = $1", [id]);
  await act(id, 'more-time', { minutes: 5 });
  assert.equal((await row(id)).minutes_left, 5, 'counted from now when already late');
  await notificationsSaved();
  const { rows: told } = await pool.query("SELECT n.body, n.url FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.email = 'c@example.com' AND n.title = 'Your food needs a little longer' ORDER BY n.id");
  assert.deepEqual(told.map((n) => n.body), [`Forno Rosso needs 10 more minutes for order #${id}.`, `Forno Rosso needs 5 more minutes for order #${id}.`], 'the customer is told each time');
  assert.equal(told[0].url, `/orders/${id}`);
  assert.equal(await act(id, 'ready'), 204);
  assert.equal(await act(id, 'more-time', { minutes: 5 }), 409);
  const { rows } = await pool.query('SELECT status FROM order_events WHERE order_id = $1 ORDER BY id', [id]);
  assert.deepEqual(rows.map((e) => e.status), ['placed', 'confirmed', 'preparing', 'ready']);
});

test('a restaurant never sees the customer\'s contact details or other restaurants\' orders', async () => {
  const id = await place();
  const [order] = await seen();
  assert.equal(order.customer_name, 'Asha');
  const everything = JSON.stringify([await seen(), (await kitchen('GET', '/kitchen/history')).data]);
  for (const secret of ['Private', '9876543210', 'Temple', 'delivery_code']) assert.ok(!everything.includes(secret), secret);

  assert.deepEqual(await seen(otherKitchen), []);
  for (const [action, body] of [['accept', { minutes: 20 }], ['reject', { reason: 'A dish has run out' }], ['ready'], ['more-time', { minutes: 5 }]]) {
    assert.equal(await act(id, action, body, otherKitchen), 404, action);
  }
  assert.equal((await row(id)).status, 'placed');
});

test('rejecting needs a listed reason and refunds a paid order', async () => {
  const id = await place('online');
  await customer('POST', `/orders/${id}/payment/confirm`);
  assert.equal(await act(id, 'reject', { reason: 'No' }), 400);
  assert.equal(await act(id, 'reject', { reason: 'A dish has run out' }), 204);
  const order = await row(id);
  assert.deepEqual([order.status, order.payment_status, order.cancel_reason], ['cancelled', 'refunded', 'A dish has run out']);
  assert.equal((await kitchen('GET', '/kitchen/history')).data[0].id, id);

  const accepted = await place();
  await act(accepted, 'accept', { minutes: 10 });
  assert.equal(await act(accepted, 'reject', { reason: 'A dish has run out' }), 409, 'not once cooking');
});

test('a restaurant can take over an order the admin confirmed', async () => {
  const id = await place();
  await admin('POST', `/admin/orders/${id}/status`, { status: 'confirmed' });
  assert.equal((await admin('GET', '/admin/orders')).data.orders[0].has_kitchen_login, true);
  assert.equal(await act(id, 'accept', { minutes: 15 }), 204);
  const { rows } = await pool.query("SELECT 1 FROM order_events WHERE order_id = $1 AND status = 'confirmed'", [id]);
  assert.equal(rows.length, 1, 'confirmed once');
});

test('accepting and cancelling at the same moment never both succeed', async () => {
  const id = await place();
  const results = await Promise.all([act(id, 'accept', { minutes: 20 }), customer('POST', `/orders/${id}/cancel`).then((r) => r.status)]);
  assert.deepEqual(results.sort(), [204, 409]);
});

test('a restaurant manages only its own menu and opening', async () => {
  const dish = { category: 'Specials', name: 'Test Dish', description: '', price: 99, image: null, is_veg: true, is_bestseller: false, is_available: true };
  const { status, data: { id } } = await kitchen('POST', '/kitchen/items', dish);
  assert.equal(status, 201);
  assert.ok((await kitchen('GET', '/kitchen/menu')).data.menu.some((d) => d.id === id));
  assert.ok(!(await otherKitchen('GET', '/kitchen/menu')).data.menu.some((d) => d.id === id));
  assert.equal((await otherKitchen('PUT', `/kitchen/items/${id}`, { ...dish, price: 1 })).status, 404);
  assert.equal((await otherKitchen('PATCH', `/kitchen/items/${id}`, { is_available: false })).status, 404);
  assert.equal((await otherKitchen('DELETE', `/kitchen/items/${id}`)).status, 404);
  assert.equal((await kitchen('PUT', `/kitchen/items/${id}`, { ...dish, price: 120 })).status, 204);
  assert.equal((await kitchen('PATCH', `/kitchen/items/${id}`, { is_available: false })).status, 204);
  const { rows: [saved] } = await pool.query('SELECT price, is_available FROM menu_items WHERE id = $1', [id]);
  assert.deepEqual(saved, { price: 120, is_available: false });
  assert.equal((await kitchen('DELETE', `/kitchen/items/${id}`)).status, 204);
  assert.equal((await kitchen('DELETE', `/kitchen/items/nope`)).status, 404);

  await kitchen('PUT', '/kitchen/open', { is_open: false });
  assert.equal((await customer('GET', `/restaurants/${restaurantId}`)).data.is_open, false);
  assert.equal((await customer('GET', `/restaurants/${otherId}`)).data.is_open, true);
  await kitchen('PUT', '/kitchen/open', { is_open: true });
});

test('changing a password needs the current one and logs out other devices', async () => {
  const second = browser();
  await second('POST', '/auth/login', owner);
  assert.equal((await browser()('POST', '/auth/password', { current: 'password1', password: 'password2' })).status, 401);
  assert.equal((await kitchen('POST', '/auth/password', { current: 'wrong', password: 'password2' })).status, 400);
  assert.equal((await kitchen('POST', '/auth/password', { current: 'password1', password: 'short' })).status, 400);
  assert.equal((await kitchen('POST', '/auth/password', { current: 'password1', password: 'password2' })).status, 204);
  assert.equal((await kitchen('GET', '/kitchen')).status, 200);
  assert.equal((await second('GET', '/kitchen')).status, 401);
  assert.equal((await second('POST', '/auth/login', owner)).status, 401);
});

test('an admin can reset the password and remove the login', async () => {
  const path = `/admin/restaurants/${restaurantId}/login`;
  assert.equal((await admin('PUT', `${path}/password`, { password: 'password3' })).status, 204);
  assert.equal((await kitchen('GET', '/kitchen')).status, 401);
  assert.equal((await kitchen('POST', '/auth/login', { ...owner, password: 'password3' })).status, 200);
  assert.equal((await admin('DELETE', path)).status, 204);
  assert.equal((await kitchen('GET', '/kitchen')).status, 401);
  assert.equal((await admin('GET', path)).data, null);
  assert.equal((await admin('DELETE', path)).status, 404);
  assert.equal((await customer('GET', `/restaurants/${restaurantId}`)).status, 200, 'the restaurant stays');
});
