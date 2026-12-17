import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser, pool, server } from './test-app.js';

const admin = browser();
const customer = browser();
let adminCookie, customerId;

before(async () => {
  const login = await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  adminCookie = login.setCookie.split(';')[0];
  customerId = (await customer('POST', '/auth/signup', { name: 'Riya Das', email: 'riya@example.com', phone: '9876543210', password: 'password1', role: 'customer' })).data.id;
});

const details = { name: 'Chai Point', cuisines: 'Snacks', area: 'Patia', image: '/images/coffee.jpg', eta_minutes: 20, cost_for_two: 150, pure_veg: true, is_open: true, lat: 20.355, lng: 85.82 };
const dish = { category: 'Drinks', name: 'Masala Chai', description: '', price: 30, image: null, is_veg: true, is_bestseller: false, is_available: true };
const create = async (name) => (await admin('POST', '/admin/restaurants', { ...details, name })).data.id;
const status = async (call, ...args) => (await call(...args)).status;

test('customers cannot manage anything', async () => {
  for (const [method, path] of [['GET', '/admin/dashboard'], ['POST', '/admin/restaurants'], ['DELETE', '/admin/items/1'], ['POST', '/admin/photos'],
    ['GET', '/admin/coupons'], ['GET', '/admin/customers'], ['PATCH', '/admin/customers/1']]) {
    assert.equal(await status(customer, method, path, method === 'GET' ? undefined : {}), 403, path);
  }
});

test('an admin can add, edit, close and delete a restaurant', async () => {
  const id = await create('Chai Point');
  assert.equal(await status(admin, 'POST', '/admin/restaurants', details), 409, 'same name');
  assert.equal(await status(admin, 'PUT', `/admin/restaurants/${id}`, { ...details, name: 'Forno Rosso' }), 409);
  assert.equal(await status(admin, 'PUT', `/admin/restaurants/${id}`, { ...details, area: 'Nayapalli' }), 204);
  assert.equal(await status(admin, 'PATCH', `/admin/restaurants/${id}`, { is_open: false }), 204);
  const { data } = await customer('GET', `/restaurants/${id}`);
  assert.deepEqual([data.area, data.is_open], ['Nayapalli', false]);
  assert.equal(await status(admin, 'DELETE', `/admin/restaurants/${id}`), 204);
  assert.equal(await status(customer, 'GET', `/restaurants/${id}`), 404);
  for (const bad of [{ name: '' }, { eta_minutes: 0 }, { eta_minutes: '20' }, { cost_for_two: 1.5 }, { image: 'javascript:alert(1)' }, { image: '/uploads/../.env' }, { pure_veg: 'yes' }, { lat: null }, { lat: 12.97, lng: 77.59 }]) {
    assert.equal(await status(admin, 'POST', '/admin/restaurants', { ...details, name: 'Bad', ...bad }), 400, JSON.stringify(bad));
  }
});

test('an admin can add, edit, sell out and delete a dish', async () => {
  const id = await create('Dish Test');
  const item = (await admin('POST', `/admin/restaurants/${id}/items`, dish)).data.id;
  assert.equal(await status(admin, 'PUT', `/admin/items/${item}`, { ...dish, price: 35 }), 204);
  assert.equal(await status(admin, 'PATCH', `/admin/items/${item}`, { is_available: false }), 204);
  const [saved] = (await customer('GET', `/restaurants/${id}`)).data.menu;
  assert.deepEqual([saved.price, saved.is_available], [35, false]);
  for (const price of [0, -5, 10.5, '30', null]) assert.equal(await status(admin, 'PUT', `/admin/items/${item}`, { ...dish, price }), 400);
  assert.equal(await status(admin, 'DELETE', `/admin/items/${item}`), 204);
  assert.equal(await status(admin, 'DELETE', `/admin/items/${item}`), 404);
});

test('a pure veg restaurant cannot have non-veg dishes', async () => {
  const id = await create('Veg Test');
  assert.equal(await status(admin, 'POST', `/admin/restaurants/${id}/items`, { ...dish, is_veg: false }), 400);
  await admin('PUT', `/admin/restaurants/${id}`, { ...details, name: 'Veg Test', pure_veg: false });
  assert.equal(await status(admin, 'POST', `/admin/restaurants/${id}/items`, { ...dish, is_veg: false }), 201);
  assert.equal(await status(admin, 'PUT', `/admin/restaurants/${id}`, { ...details, name: 'Veg Test' }), 409);
});

test('photos are checked by content, not by name', async () => {
  const base = `http://127.0.0.1:${server.address().port}`;
  const upload = (body, type = 'image/png') => fetch(`${base}/api/admin/photos`, { method: 'POST', headers: { cookie: adminCookie, 'Content-Type': type }, body });
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]);
  const saved = await upload(png);
  assert.equal(saved.status, 201);
  const photo = await fetch(base + (await saved.json()).path);
  assert.equal(photo.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await photo.arrayBuffer()), png);
  assert.equal((await upload('<script>alert(1)</script>')).status, 400);
  assert.equal((await upload('<svg/>', 'image/svg+xml')).status, 400);
  assert.equal((await upload(Buffer.alloc(6 * 1024 * 1024))).status, 413);
  assert.equal((await fetch(`${base}/uploads/missing.png`)).status, 404);
});

test('coupons can be created, changed and turned off', async () => {
  const coupon = { code: 'diwali30', percent_off: 30, max_discount: 120, min_order: 300 };
  assert.equal(await status(admin, 'POST', '/admin/coupons', coupon), 201);
  assert.equal(await status(admin, 'POST', '/admin/coupons', coupon), 409);
  assert.equal(await status(admin, 'POST', '/admin/coupons', { ...coupon, code: 'BAD CODE' }), 400);
  assert.equal(await status(admin, 'PUT', '/admin/coupons/DIWALI30', { ...coupon, percent_off: 101 }), 400);
  assert.equal(await status(admin, 'PUT', '/admin/coupons/DIWALI30', { ...coupon, min_order: 0 }), 204);
  const offers = async () => (await customer('GET', '/orders/coupons')).data;
  assert.equal((await offers()).find((c) => c.code === 'DIWALI30').description, '30% off up to ₹120');
  for (const bad of [99999, 'x', {}]) assert.equal(await status(admin, 'PUT', '/admin/coupons/DIWALI30', { ...coupon, restaurant_id: bad }), 400);
  const { id, name } = (await customer('GET', '/restaurants')).data[0];
  assert.equal(await status(admin, 'PUT', '/admin/coupons/DIWALI30', { ...coupon, restaurant_id: id }), 204);
  assert.equal((await offers()).find((c) => c.code === 'DIWALI30').restaurant_name, name);
  await admin('PATCH', '/admin/coupons/DIWALI30', { is_active: false });
  assert.ok(!(await offers()).some((c) => c.code === 'DIWALI30'));
});

test('the dashboard counts delivered orders on their delivery day in India', async () => {
  const [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  const add = (total, state, delivered) => pool.query(
    `INSERT INTO orders (customer_id, restaurant_id, status, address, area, payment_method, subtotal, delivery_fee, tax, total, delivery_code, delivered_at)
     VALUES ($1, $2, $3, 'x', 'x', 'cod', $4, 0, 0, $4, '0000', ${delivered})`, [customerId, restaurantId, state, total]);
  const midnight = "(date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')";
  await add(100, 'delivered', midnight);
  await add(200, 'delivered', `${midnight} - interval '1 second'`);
  await add(400, 'delivered', `${midnight} - interval '10 days'`);
  await add(800, 'cancelled', 'NULL');
  await add(1600, 'placed', 'NULL');

  const { data } = await admin('GET', '/admin/dashboard');
  assert.equal(data.daily.length, 7);
  assert.deepEqual(data.daily.slice(-2).map((d) => d.sales), [200, 100]);
  assert.deepEqual([data.active_orders, data.new_orders], [1, 1]);
  assert.deepEqual(data.restaurants.map((r) => [r.name, r.sales]), [['Forno Rosso', 300]]);
  const month = (await admin('GET', '/admin/dashboard?days=30')).data;
  assert.equal(month.daily.reduce((sum, d) => sum + d.sales, 0), 700);
  assert.equal(await status(admin, 'GET', '/admin/dashboard?days=9999'), 400);
  assert.equal(await status(admin, 'DELETE', `/admin/restaurants/${restaurantId}`), 409, 'has orders');
});

test('customers can be found and blocked', async () => {
  const { data } = await admin('GET', '/admin/customers?q=RIYA');
  assert.deepEqual(data.map((c) => [c.name, c.orders, c.spent]), [['Riya Das', 5, 700]]);
  assert.equal((await admin('GET', '/admin/customers?q=%25')).data.length, 0);
  assert.equal(await status(admin, 'PATCH', `/admin/customers/${customerId}`, { status: 'blocked' }), 204);
  assert.equal((await customer('GET', '/auth/me')).data, null);
  assert.equal(await status(customer, 'POST', '/auth/login', { email: 'riya@example.com', password: 'password1' }), 403);
  const me = (await admin('GET', '/auth/me')).data;
  assert.equal(await status(admin, 'PATCH', `/admin/customers/${me.id}`, { status: 'blocked' }), 404);
});
