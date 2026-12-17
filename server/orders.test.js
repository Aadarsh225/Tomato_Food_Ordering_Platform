import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const requestId = () => randomBytes(16).toString('hex');
const customer = browser();
const stranger = browser();
let restaurantId, margherita, lemonade, addressId;

const signup = (call, email) => call('POST', '/auth/signup', { name: 'Test Person', email, phone: '9876543210', password: 'password1', role: 'customer' });
const home = { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 };

before(async () => {
  await signup(customer, 'buyer@example.com');
  await signup(stranger, 'stranger@example.com');
  addressId = (await customer('POST', '/addresses', home)).data.id;
  restaurantId = (await customer('GET', '/restaurants?q=forno')).data[0].id;
  const { menu } = (await customer('GET', `/restaurants/${restaurantId}`)).data;
  margherita = menu.find((item) => item.name === 'Margherita').id;
  lemonade = menu.find((item) => item.name === 'Mint Lemonade').id;
});

const quote = async (items, couponCode) => (await customer('POST', '/orders/quote', { restaurantId, items, couponCode })).data;
const orderBody = (extra) => ({
  restaurantId, items: [{ id: margherita, quantity: 1 }], addressId, paymentMethod: 'cod', requestId: requestId(), total: 349, ...extra,
});
const countOrders = async () => Number((await pool.query('SELECT count(*) FROM orders')).rows[0].count);

test('the bill adds delivery and 5% tax', async () => {
  const bill = await quote([{ id: margherita, quantity: 1 }]);
  assert.deepEqual([bill.subtotal, bill.delivery_fee, bill.tax, bill.total], [299, 35, 15, 349]);
});

test('delivery is free on large orders, and the coupon discount is capped', async () => {
  const bill = await quote([{ id: margherita, quantity: 2 }], 'welcome50');
  assert.deepEqual([bill.subtotal, bill.discount, bill.delivery_fee, bill.tax, bill.total], [598, 100, 0, 25, 523]);
});

test('coupons explain why they do not apply', async () => {
  assert.equal((await quote([{ id: lemonade, quantity: 1 }], 'WELCOME50')).coupon_error, 'Add ₹100 more to use WELCOME50.');
  assert.match((await quote([{ id: lemonade, quantity: 1 }], 'FAKE')).coupon_error, /not valid/);
});

test('an offer for one restaurant works and is shown only there', async () => {
  const all = (await customer('GET', '/restaurants')).data;
  const smash = all.find((r) => r.name === 'Smash Street');
  const forno = all.find((r) => r.id === restaurantId);
  assert.deepEqual([forno.offer.code, forno.offer.percent_off, all.find((r) => r.name === 'Wok Junction').offer], ['FORNO30', 30, null]);
  assert.equal((await quote([{ id: margherita, quantity: 1 }], 'FORNO30')).discount, 89);
  const wrong = await quote([{ id: margherita, quantity: 1 }], 'smash40');
  assert.deepEqual([wrong.coupon_error, wrong.discount], ['SMASH40 works only at Smash Street.', 0]);
  assert.equal((await customer('POST', '/orders', orderBody({ couponCode: 'SMASH40' }))).status, 409);

  const codes = async (query) => (await customer('GET', `/orders/coupons${query}`)).data.map((c) => c.code);
  assert.deepEqual(await codes(`?restaurantId=${restaurantId}`), ['WELCOME50', 'TOMATO20', 'FORNO30']);
  assert.ok((await codes('')).includes('SMASH40'));
  await pool.query('UPDATE restaurants SET is_open = FALSE WHERE id = $1', [smash.id]);
  assert.ok(!(await codes('')).includes('SMASH40'), 'not advertised while closed');
  await pool.query('UPDATE restaurants SET is_open = TRUE WHERE id = $1', [smash.id]);
});

test('bad quantities and repeated dishes are refused', async () => {
  for (const items of [[], null, [{ id: margherita, quantity: 0 }], [{ id: margherita, quantity: -2 }], [{ id: margherita, quantity: 1.5 }],
    [{ id: margherita, quantity: 21 }], [{ id: margherita, quantity: 1 }, { id: margherita, quantity: 1 }]]) {
    assert.equal((await customer('POST', '/orders/quote', { restaurantId, items })).status, 400, JSON.stringify(items));
  }
});

test('a customer can place an order and read it back', async () => {
  const { status, data } = await customer('POST', '/orders', orderBody({ note: 'Ring the bell' }));
  assert.equal(status, 201);
  const order = (await customer('GET', `/orders/${data.id}`)).data;
  assert.equal(order.status, 'placed');
  assert.equal(order.total, 349);
  assert.equal(order.payment_status, 'pending');
  assert.equal(order.address, '12 Temple Road');
  assert.match(order.delivery_code, /^\d{4}$/);
  assert.deepEqual(order.items.map((i) => [i.name, i.quantity]), [['Margherita (Regular)', 1]]);
  assert.equal((await stranger('GET', `/orders/${data.id}`)).status, 404);
  assert.equal((await stranger('GET', '/orders')).data.length, 0);
});

test('sending the same checkout twice creates one order', async () => {
  const before = await countOrders();
  const body = orderBody();
  const results = await Promise.all([customer('POST', '/orders', body), customer('POST', '/orders', body)]);
  results.push(await customer('POST', '/orders', body));
  assert.equal(new Set(results.map((r) => r.data.id)).size, 1);
  assert.equal(await countOrders(), before + 1);
});

test('orders with a wrong total, address, payment or login are refused', async () => {
  const before = await countOrders();
  assert.equal((await customer('POST', '/orders', orderBody({ total: 1 }))).status, 409);
  assert.equal((await stranger('POST', '/orders', orderBody())).status, 400);
  assert.equal((await customer('POST', '/orders', orderBody({ paymentMethod: 'free' }))).status, 400);
  assert.equal((await browser()('POST', '/orders', orderBody())).status, 401);
  assert.equal(await countOrders(), before);
});

test('closed restaurants and sold-out dishes cannot be ordered', async () => {
  await pool.query('UPDATE restaurants SET is_open = FALSE WHERE id = $1', [restaurantId]);
  assert.equal((await customer('POST', '/orders', orderBody())).status, 409);
  await pool.query('UPDATE restaurants SET is_open = TRUE WHERE id = $1', [restaurantId]);
  await pool.query('UPDATE menu_items SET is_available = FALSE WHERE id = $1', [margherita]);
  assert.deepEqual((await quote([{ id: margherita, quantity: 1 }])).unavailable, [0]);
  assert.equal((await customer('POST', '/orders', orderBody())).status, 409);
  await pool.query('UPDATE menu_items SET is_available = TRUE WHERE id = $1', [margherita]);
});

test('customers can only remove their own addresses', async () => {
  const { data } = await customer('POST', '/addresses', home);
  assert.equal((await stranger('DELETE', `/addresses/${data.id}`)).status, 404);
  assert.equal((await customer('DELETE', `/addresses/${data.id}`)).status, 204);
  assert.equal((await customer('POST', '/addresses', { ...home, line: '' })).status, 400);
});
