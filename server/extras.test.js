import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { announceDueOrders } from './dispatch.js';
import { notificationsSaved } from './live.js';
import { openSlots, readSlot } from './schedule.js';
import { addSampleOptions } from './seed.js';

const admin = browser(), customer = browser(), stranger = browser(), agent = browser();
let restaurantId, pizza, lemonade, addressId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  const person = { name: 'Test Person', phone: '9876543210', password: 'password1' };
  await customer('POST', '/auth/signup', { ...person, email: 'c@example.com', role: 'customer' });
  await stranger('POST', '/auth/signup', { ...person, email: 's@example.com', role: 'customer' });
  const { data } = await agent('POST', '/auth/signup', { ...person, email: 'a@example.com', role: 'agent', vehicle: 'Scooter' });
  await admin('PATCH', `/admin/agents/${data.id}`, { status: 'active' });
  await agent('PUT', '/agent/online', { online: true });
  addressId = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
  restaurantId = (await customer('GET', '/restaurants?q=forno')).data[0].id;
  const { menu } = (await customer('GET', `/restaurants/${restaurantId}`)).data;
  pizza = menu.find((d) => d.name === 'Margherita');
  lemonade = menu.find((d) => d.name === 'Mint Lemonade');
});

const quote = (items, extra) => customer('POST', '/orders/quote', { restaurantId, items, addressId, ...extra });
async function order(items, extra) {
  const { data: { total } } = await quote(items, extra);
  return customer('POST', '/orders', { restaurantId, items, addressId, total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex'), ...extra });
}
const large = () => ({ id: pizza.id, size: 'Large', addons: ['Olives', 'Extra cheese'], quantity: 2 });

test('sizes and add-ons are priced on the server', async () => {
  const { data } = await quote([large(), { id: pizza.id, quantity: 1 }, { id: lemonade.id, quantity: 1 }]);
  assert.deepEqual(data.lines.map((l) => [l.index, l.size, l.price]), [[0, 'Large', 549], [1, 'Regular', 299], [2, null, 99]]);
  assert.equal(data.subtotal, 549 * 2 + 299 + 99);
  const gone = [{ id: pizza.id, size: 'Huge', quantity: 1 }, { id: pizza.id, addons: ['Gold'], quantity: 1 }, { id: lemonade.id, size: 'Large', quantity: 1 }, { id: lemonade.id, quantity: 1 }];
  assert.deepEqual((await quote(gone)).data.unavailable, [0, 1, 2]);
  assert.equal((await order(gone)).status, 409);
});

test('malformed choices are refused', async () => {
  for (const bad of [{ size: 5 }, { size: '' }, { addons: 'Olives' }, { addons: [1] }, { addons: ['Olives', 'Olives'] }]) {
    assert.equal((await quote([{ id: pizza.id, quantity: 1, ...bad }])).status, 400, JSON.stringify(bad));
  }
  const same = [{ ...large() }, { ...large(), addons: ['Extra cheese', 'Olives'] }];
  assert.equal((await quote(same)).status, 400, 'the same choices in another order are the same line');
});

test('everyone sees the choices, and the order can be repeated at current prices', async () => {
  const { data: { id } } = await order([large(), { id: lemonade.id, quantity: 1 }]);
  const name = 'Margherita (Large, Olives, Extra cheese)';
  const { items } = (await customer('GET', `/orders/${id}`)).data;
  assert.deepEqual([items[0].name, items[0].price, items[1].name], [name, 549, 'Mint Lemonade']);
  assert.equal((await admin('GET', '/admin/orders')).data.orders.find((o) => o.id === id).items[0].name, name);

  assert.equal((await stranger('GET', `/orders/${id}/again`)).status, 404);
  const dish = { ...pizza, sizes: [{ name: 'Large', price: 500 }, { name: 'Regular', price: 310 }] };
  assert.equal((await admin('PUT', `/admin/items/${pizza.id}`, dish)).status, 204);
  await admin('PATCH', `/admin/items/${lemonade.id}`, { is_available: false });
  const { data: again } = await customer('GET', `/orders/${id}/again`);
  assert.deepEqual([again.restaurant.id, again.items.length, again.items[0].price, again.items[0].quantity, again.missing], [restaurantId, 1, 600, 2, ['Mint Lemonade']]);
  await admin('PATCH', `/admin/items/${lemonade.id}`, { is_available: true });
});

test('a dish with sizes costs at least its smallest size', async () => {
  const save = (extra) => admin('PUT', `/admin/items/${pizza.id}`, { ...pizza, ...extra }).then((r) => r.status);
  assert.equal(await save({ sizes: [{ name: 'Big', price: 450 }, { name: 'Small', price: 250 }], price: undefined }), 204);
  const { rows: [row] } = await pool.query('SELECT price, sizes FROM menu_items WHERE id = $1', [pizza.id]);
  assert.deepEqual([row.price, row.sizes.map((s) => s.name)], [250, ['Small', 'Big']]);
  for (const bad of [{ sizes: [{ name: 'Only', price: 9 }] }, { sizes: [{ name: 'A', price: 1 }, { name: 'a', price: 2 }] }, { sizes: 'x' }, { sizes: [null, null] },
    { addons: [{ name: 'Nuts', price: -1 }] }, { addons: [{ name: '', price: 1 }] }, { addons: Array.from({ length: 11 }, (_, i) => ({ name: `n${i}`, price: 1 })) }]) {
    assert.equal(await save(bad), 400, JSON.stringify(bad));
  }
  // Sample choices never come back once an admin has removed them.
  assert.equal(await save({ sizes: [], addons: [], price: 299 }), 204);
  await addSampleOptions();
  assert.deepEqual((await pool.query('SELECT sizes, addons FROM menu_items WHERE id = $1', [pizza.id])).rows[0], { sizes: [], addons: [] });
  assert.equal(await save({}), 204);
});

test('favourites belong to one customer', async () => {
  assert.equal((await customer('PUT', `/favourites/${restaurantId}`)).status, 204);
  assert.equal((await customer('PUT', `/favourites/${restaurantId}`)).status, 204, 'twice is fine');
  assert.deepEqual((await customer('GET', '/favourites')).data, [restaurantId]);
  assert.deepEqual((await stranger('GET', '/favourites')).data, []);
  assert.equal((await customer('PUT', '/favourites/99999')).status, 404);
  await stranger('DELETE', `/favourites/${restaurantId}`);
  assert.equal((await customer('GET', '/favourites')).data.length, 1);
  await customer('DELETE', `/favourites/${restaurantId}`);
  assert.deepEqual((await customer('GET', '/favourites')).data, []);
});

test('a tip is added to the bill and goes to the agent, not into sales', async () => {
  const items = [{ id: lemonade.id, quantity: 1 }];
  const [without, withTip] = [(await quote(items)).data, (await quote(items, { tip: 30 })).data];
  assert.deepEqual([withTip.total - without.total, withTip.tax], [30, without.tax]);
  for (const tip of [-1, 501, 2.5, '30']) assert.equal((await quote(items, { tip })).status, 400);

  await pool.query('DELETE FROM orders');
  const { data: { id } } = await order(items, { tip: 30 });
  for (const status of ['confirmed', 'preparing', 'ready']) await admin('POST', `/admin/orders/${id}/status`, { status });
  const [offer] = (await agent('GET', '/agent')).data.offers;
  assert.deepEqual([offer.earning, offer.tip], [70, 30]);
  await agent('POST', `/agent/orders/${id}/accept`);
  await agent('POST', `/agent/orders/${id}/pickup`);
  const { delivery_code: code } = (await customer('GET', `/orders/${id}`)).data;
  assert.equal((await agent('POST', `/agent/orders/${id}/deliver`, { code })).status, 204);
  assert.equal((await agent('GET', '/agent')).data.earnings.today, 70);
  assert.equal((await admin('GET', '/admin/dashboard')).data.daily.at(-1).sales, withTip.total - 30);
});

test('delivery times are half hours from 10 am to 10:30 pm in India, for three days', () => {
  const now = Date.parse('2026-12-17T14:10:00+05:30');
  const slots = openSlots({ eta_minutes: 30 }, now);
  assert.equal(slots[0], new Date('2026-12-17T15:30:00+05:30').toISOString());
  assert.equal(slots.at(-1), new Date('2026-12-19T22:30:00+05:30').toISOString());
  assert.ok(slots.includes(new Date('2026-12-18T10:00:00+05:30').toISOString()));
  assert.ok(!slots.includes(new Date('2026-12-18T09:30:00+05:30').toISOString()));
  assert.equal(openSlots({ eta_minutes: 30 }, Date.parse('2026-12-17T23:30:00+05:30'))[0], new Date('2026-12-18T10:00:00+05:30').toISOString());
  // Still accepted a few minutes after the page was opened, but not much later.
  const minutesLater = (n) => readSlot(slots[0], { eta_minutes: 30 }, now + n * 60_000);
  assert.equal(minutesLater(25).startsAt, new Date('2026-12-17T15:00:00+05:30').toISOString());
  assert.throws(() => minutesLater(40), /no longer available/);
});

test('a booked order waits until its time', async () => {
  const items = [{ id: lemonade.id, quantity: 1 }];
  const { data: slots } = await customer('GET', `/orders/slots?restaurantId=${restaurantId}`);
  for (const scheduledFor of ['soon', 5, new Date().toISOString(), '2020-01-01T10:00:00.000Z']) {
    assert.equal((await order(items, { scheduledFor })).status, 409, String(scheduledFor));
  }
  const { data: { id }, status } = await order(items, { scheduledFor: slots.at(-1) });
  assert.equal(status, 201);
  assert.equal((await customer('GET', `/orders/${id}`)).data.scheduled_for, slots.at(-1));
  const confirm = () => admin('POST', `/admin/orders/${id}/status`, { status: 'confirmed' });
  const early = await confirm();
  assert.equal(early.status, 409);
  assert.match(early.data.error, /booked for later/);

  await admin('POST', `/admin/restaurants/${restaurantId}/login`, { name: 'Rosa', email: 'rosa@example.com', phone: '9876543211', password: 'password1' });
  const kitchen = browser();
  await kitchen('POST', '/auth/login', { email: 'rosa@example.com', password: 'password1' });
  const mine = async () => (await kitchen('GET', '/kitchen')).data.orders.find((o) => o.id === id);
  assert.equal((await mine()).is_due, false);
  assert.equal((await kitchen('POST', `/kitchen/orders/${id}/accept`, { minutes: 20 })).status, 409);

  await announceDueOrders();
  await pool.query('UPDATE orders SET starts_at = now() WHERE id = $1', [id]);
  assert.equal(await announceDueOrders(), true);
  assert.equal(await announceDueOrders(), false, 'announced once');
  await notificationsSaved();
  const { rows: told } = await pool.query("SELECT n.body, n.url FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.email = 'c@example.com' AND n.title = 'Your booked order is starting'");
  assert.equal(told.length, 1, 'the customer is told once');
  assert.match(told[0].body, /^Forno Rosso, booked for \w{3}, \d{1,2}:\d{2} [ap]m$/);
  assert.equal(told[0].url, `/orders/${id}`);
  assert.equal((await mine()).is_due, true);
  assert.equal((await kitchen('POST', `/kitchen/orders/${id}/accept`, { minutes: 20 })).status, 204);
});

test('a booked order can be cancelled by the customer', async () => {
  const { data: slots } = await customer('GET', `/orders/slots?restaurantId=${restaurantId}`);
  const { data: { id } } = await order([{ id: lemonade.id, quantity: 1 }], { scheduledFor: slots.at(-1) });
  assert.equal((await customer('POST', `/orders/${id}/cancel`)).status, 204);
});
