import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { toCsv } from './admin-reports.js';

const admin = browser(), customer = browser(), guest = browser();
let orderId, restaurantName;
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const shift = (days) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { name: 'Asha Rao', phone: '9876543210', password: 'password1', email: 'c@example.com', role: 'customer' });
  const addressId = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
  const [r] = (await customer('GET', '/restaurants?q=forno')).data;
  restaurantName = r.name;
  const cart = { restaurantId: r.id, items: [{ id: (await customer('GET', `/restaurants/${r.id}`)).data.menu[0].id, quantity: 2 }], addressId };
  const { data: { total } } = await customer('POST', '/orders/quote', cart);
  orderId = (await customer('POST', '/orders', { ...cart, total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') })).data.id;
});

test('spreadsheet cells are quoted, and text that looks like a formula is not run', () => {
  const csv = toCsv([['a', 'Name'], ['b', 'Amount']], [{ a: 'Rao, "Asha"', b: 12 }, { a: '=HYPERLINK("x")', b: -5 }, { a: 'two\nlines', b: null }, { a: '+91 98', b: 0 }]);
  assert.equal(csv, 'Name,Amount\r\n"Rao, ""Asha""",12\r\n"\'=HYPERLINK(""x"")",-5\r\n"two\nlines",\r\n\'+91 98,0');
});

test('reports are for admins, over a range of up to a year', async () => {
  const path = (kind, from = today, to = today) => `/admin/reports/${kind}?from=${from}&to=${to}`;
  assert.equal((await guest('GET', path('orders'))).status, 401);
  assert.equal((await customer('GET', path('orders'))).status, 403);
  for (const kind of ['nope', 'constructor', 'toString']) assert.equal((await admin('GET', path(kind))).status, 404, kind);
  for (const [from, to, why] of [['2026-02-30', today, 'no such day'], [today, shift(-1), 'backwards'], [shift(-366), today, 'over a year'], ['', today, 'missing'], ['19-12-2026', today, 'wrong format']]) {
    assert.equal((await admin('GET', path('orders', from, to))).status, 400, why);
  }
  assert.equal((await admin('GET', path('orders', shift(-365), today))).status, 200, 'a full year');
});

test('the orders report lists the day\'s orders without phone numbers or addresses', async () => {
  const res = await admin('GET', `/admin/reports/orders?from=${today}&to=${today}`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/csv/);
  assert.equal(res.headers.get('content-disposition'), `attachment; filename="tomato-orders-${today}-to-${today}.csv"`);
  const [header, ...lines] = res.data.replace(/^\uFEFF/, '').trim().split('\r\n');
  assert.ok(header.startsWith('Order,Placed at (India),Restaurant,Customer,Status'));
  assert.equal(lines.length, 1);
  assert.ok(lines[0].startsWith(`${orderId},`) && lines[0].includes(restaurantName) && lines[0].includes('Asha Rao'));
  assert.ok(!res.data.includes('9876543210') && !res.data.includes('Temple Road'));
  const yesterday = (await admin('GET', `/admin/reports/orders?from=${shift(-1)}&to=${shift(-1)}`)).data;
  assert.equal(yesterday.replace(/^\uFEFF/, '').trim().split('\r\n').length, 1, 'only the header');
});

test('the payout and agent reports match the restaurant\'s and agent\'s own pages', async () => {
  await pool.query("UPDATE orders SET status = 'delivered', delivered_at = now() WHERE id = $1", [orderId]);
  const { rows: [o] } = await pool.query('SELECT subtotal FROM orders WHERE id = $1', [orderId]);
  const csv = (await admin('GET', `/admin/reports/payouts?from=${today}&to=${today}`)).data;
  const forno = csv.split('\r\n').find((line) => line.startsWith(restaurantName));
  const sales = o.subtotal;
  const commission = Math.round(sales * 0.2);
  assert.equal(forno, `${restaurantName},1,${sales},0,0,${commission},0,${sales - commission}`);
  assert.equal(csv.trim().split('\r\n').length, 1 + (await pool.query('SELECT count(*)::int FROM restaurants')).rows[0].count, 'every restaurant, even with no orders');

  const agents = (await admin('GET', `/admin/reports/agents?from=${today}&to=${today}`)).data;
  assert.ok(agents.replace(/^\uFEFF/, '').startsWith('Agent,Email,Deliveries,Delivery pay,Goal bonuses,Total earned,Cash collected'));
});

test('banners show on the home page from their first day to their last', async () => {
  const banner = { title: 'Biryani week', subtitle: 'The best biryani in town', image: '/images/biryani.jpg', link: '/collections/biryani', starts_on: today, ends_on: shift(7) };
  assert.equal((await customer('POST', '/admin/banners', banner)).status, 403);
  for (const [change, why] of [
    [{ link: 'https://evil.example' }, 'another site'], [{ link: '//evil.example' }, 'another site without a scheme'], [{ link: 'javascript:alert(1)' }, 'script'],
    [{ image: 'https://evil.example/x.jpg' }, 'outside picture'], [{ title: 'Hi' }, 'short title'], [{ ends_on: shift(-1) }, 'ends before it starts'],
  ]) assert.equal((await admin('POST', '/admin/banners', { ...banner, ...change })).status, 400, why);

  const { status, data: live } = await admin('POST', '/admin/banners', banner);
  assert.equal(status, 201);
  const future = (await admin('POST', '/admin/banners', { ...banner, title: 'New year', starts_on: shift(10), ends_on: shift(12) })).data;
  const past = (await admin('POST', '/admin/banners', { ...banner, title: 'Diwali', starts_on: shift(-30), ends_on: shift(-1) })).data;

  assert.deepEqual((await guest('GET', '/banners')).data.map((b) => b.title), ['Biryani week'], 'only today\'s, for anyone');
  assert.deepEqual((await admin('GET', '/admin/banners')).data.map((b) => [b.title, b.is_live]), [['New year', false], ['Biryani week', true], ['Diwali', false]]);

  assert.equal((await admin('PUT', `/admin/banners/${future.id}`, { ...banner, title: 'New year', starts_on: shift(-1) })).status, 204);
  assert.equal((await guest('GET', '/banners')).data.length, 2);
  assert.equal((await admin('PUT', '/admin/banners/99999', banner)).status, 404);
  for (const b of [live, future, past]) assert.equal((await admin('DELETE', `/admin/banners/${b.id}`)).status, 204);
  assert.deepEqual((await guest('GET', '/banners')).data, []);
});
