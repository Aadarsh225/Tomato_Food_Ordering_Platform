import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, beforeEach, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { startFakeRazorpay } from './fake-services.js';

const customer = browser(), friend = browser(), admin = browser();
const person = { name: 'Riya Das', phone: '9876543210', password: 'password1', role: 'customer' };
const home = { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 };
let restaurantId, menu, ids = {};

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  ids.customer = (await customer('POST', '/auth/signup', { ...person, email: 'c@example.com' })).data.id;
  ids.address = (await customer('POST', '/addresses', home)).data.id;
  restaurantId = (await customer('GET', '/restaurants?q=forno')).data[0].id;
  menu = (await customer('GET', `/restaurants/${restaurantId}`)).data.menu;
});
beforeEach(async () => {
  await pool.query('DELETE FROM orders');
  await pool.query('DELETE FROM wallet_entries');
  await pool.query('UPDATE users SET gold_until = NULL');
});

const cart = (extra) => ({ restaurantId, items: [{ id: menu[0].id, quantity: 1 }], addressId: ids.address, ...extra });
const quote = async (extra, call = customer) => (await call('POST', '/orders/quote', cart(extra))).data;
const wallet = async (call = customer) => (await call('GET', '/wallet')).data;
const add = (amount) => customer('POST', '/wallet/add', { amount }).then((r) => r.status);
const order = async (extra, call = customer) => {
  const bill = await quote(extra, call);
  return call('POST', '/orders', { ...cart({ paymentMethod: 'cod', ...extra }), total: bill.total, requestId: randomBytes(16).toString('hex') });
};
const row = async (id) => (await pool.query('SELECT * FROM orders WHERE id = $1', [id])).rows[0];

test('money can be added within limits', async () => {
  for (const bad of [0, -100, 49, 5001, 100.5, '100', null]) assert.equal(await add(bad), 400, String(bad));
  assert.equal(await add(5000), 204);
  assert.equal(await add(4000), 204);
  assert.deepEqual((await Promise.all([add(1000), add(1000)])).sort(), [204, 409], 'never more than ₹10,000');
  assert.equal((await wallet()).balance, 10_000);
  assert.equal((await browser()('GET', '/wallet')).status, 401);
  assert.equal((await admin('GET', '/wallet')).status, 403);
});

test('the wallet pays part of an order, and comes back when it is cancelled', async () => {
  await add(100);
  assert.equal((await quote()).wallet_used, 0, 'only when asked');
  const bill = await quote({ useWallet: true });
  assert.deepEqual([bill.wallet_used, bill.total], [100, 249]);
  const { data: { id } } = await order({ useWallet: true });
  const saved = await row(id);
  assert.deepEqual([saved.total, saved.wallet_used, saved.payment_method, saved.payment_status], [249, 100, 'cod', 'pending']);
  assert.equal((await wallet()).balance, 0);
  await customer('POST', `/orders/${id}/cancel`);
  assert.equal((await wallet()).balance, 100);
  assert.deepEqual((await wallet()).entries.map((e) => [e.kind, e.amount]), [['refund', 100], ['order', -100], ['added', 100]]);
});

test('a wallet that covers everything needs no other payment', async () => {
  await add(1000);
  const { data: { id } } = await order({ useWallet: true });
  const saved = await row(id);
  assert.deepEqual([saved.status, saved.total, saved.wallet_used, saved.payment_method, saved.payment_status, saved.gateway], ['placed', 0, 349, 'online', 'paid', 'wallet']);
  await admin('POST', `/admin/orders/${id}/cancel`, { reason: 'Kitchen closed early' });
  assert.deepEqual([(await wallet()).balance, (await row(id)).payment_status], [1000, 'refunded']);
});

test('the same money cannot be spent twice at once', async () => {
  await add(200);
  const { total } = await quote({ useWallet: true });
  const send = () => customer('POST', '/orders', { ...cart({ paymentMethod: 'cod', useWallet: true }), total, requestId: randomBytes(16).toString('hex') }).then((r) => r.status);
  assert.deepEqual((await Promise.all([send(), send(), send()])).sort(), [201, 409, 409]);
  assert.equal((await wallet()).balance, 0);
  const body = { ...cart({ paymentMethod: 'cod' }), total: 349, requestId: 'a'.repeat(32) };
  const repeats = await Promise.all([customer('POST', '/orders', body), customer('POST', '/orders', body)]);
  assert.equal(repeats[0].data.id, repeats[1].data.id, 'a repeated request is one order');
});

test('a cancelled demo payment is returned to the wallet, an unpaid one is not', async () => {
  await add(100);
  const paid = (await order({ paymentMethod: 'online', useWallet: true })).data.id;
  assert.equal((await row(paid)).status, 'awaiting_payment');
  await customer('POST', `/orders/${paid}/payment/confirm`);
  await customer('POST', `/orders/${paid}/cancel`);
  assert.equal((await wallet()).balance, 349);
  const unpaid = (await order({ paymentMethod: 'online', useWallet: true })).data;
  assert.ok(unpaid.id);
  await customer('POST', `/orders/${unpaid.id}/cancel`);
  assert.equal((await wallet()).balance, 349);
});

test('Gold gives free delivery and an extra discount on top of a coupon', async () => {
  const before = await quote({ couponCode: 'WELCOME50' });
  assert.deepEqual([before.discount, before.gold_discount, before.delivery_fee, before.gold_could_save], [100, 0, 35, 54]);
  assert.equal((await customer('POST', '/wallet/gold', { from: 'wallet' })).status, 409, 'not enough money');
  assert.equal((await customer('POST', '/wallet/gold', { from: 'free' })).status, 400);
  await add(200);
  const join = () => customer('POST', '/wallet/gold', { from: 'wallet' }).then((r) => r.status);
  assert.deepEqual((await Promise.all([join(), join()])).sort(), [204, 409], 'charged once');
  const { balance, gold } = await wallet();
  assert.deepEqual([balance, gold.can_join], [51, false]);
  assert.ok(Math.abs(new Date(gold.until) - Date.now() - 90 * 86_400_000) < 60_000);

  const bill = await quote({ couponCode: 'WELCOME50' });
  assert.deepEqual([bill.gold_discount, bill.delivery_fee, bill.tax, bill.total, bill.gold_saved, bill.gold_could_save], [19, 0, 9, 189, 54, 0]);
  await order({ couponCode: 'WELCOME50' });
  assert.equal((await wallet()).gold.saved, 54);
  const big = await quote({ items: [{ id: menu[0].id, quantity: 5 }] });
  assert.deepEqual([big.gold_discount, big.gold_saved], [75, 75], 'capped, and delivery was free anyway');
  const small = await quote({ items: [{ id: menu.at(-1).id, quantity: 1 }] });
  assert.deepEqual([small.gold_discount, small.delivery_fee], [9, 35]);

  await pool.query("UPDATE users SET gold_until = now() + interval '5 days' WHERE id = $1", [ids.customer]);
  assert.equal((await customer('POST', '/wallet/gold', { from: 'demo' })).status, 204);
  assert.ok(new Date((await wallet()).gold.until) - Date.now() > 94 * 86_400_000, 'renewing keeps the days left');
  await pool.query("UPDATE users SET gold_until = now() - interval '1 minute' WHERE id = $1", [ids.customer]);
  assert.equal((await quote()).gold_discount, 0, 'ended');
});

test('an invitation pays both sides once, after the first delivery', async () => {
  const { invite } = await wallet();
  assert.equal((await wallet()).invite.code, invite.code, 'stays the same');
  const signup = (body) => browser()('POST', '/auth/signup', { ...person, ...body }).then((r) => r.status);
  assert.equal(await signup({ email: 'x@example.com', invite: 'WRONG' }), 400);
  const { data } = await friend('POST', '/auth/signup', { ...person, name: 'Arun', email: 'f@example.com', invite: ` ${invite.code.toLowerCase()} ` });
  assert.ok(data.id);
  const addressId = (await friend('POST', '/addresses', home)).data.id;
  const deliver = async () => {
    const { data: { id } } = await order({ addressId }, friend);
    await pool.query("UPDATE orders SET status = 'picked_up', delivery_code = '1234', agent_id = (SELECT id FROM users WHERE role = 'admin') WHERE id = $1", [id]);
    assert.equal((await admin('POST', `/admin/orders/${id}/complete`)).status, 204);
  };
  assert.equal((await wallet(friend)).balance, 0, 'not for signing up alone');
  await deliver();
  await deliver();
  assert.deepEqual([(await wallet(friend)).balance, (await wallet()).balance], [50, 50]);
  assert.deepEqual([(await wallet()).invite.friends, (await wallet()).invite.earned], [1, 50]);
});

test('sales count what the wallet paid, and real payments stop demo money', async () => {
  await add(100);
  const { data: { id } } = await order({ useWallet: true });
  await pool.query("UPDATE orders SET status = 'delivered', delivered_at = now() WHERE id = $1", [id]);
  assert.equal((await admin('GET', '/admin/dashboard')).data.daily.at(-1).sales, 349);
  const razorpay = await startFakeRazorpay();
  try {
    assert.equal(await add(100), 409);
    assert.equal((await customer('POST', '/wallet/gold', { from: 'demo' })).status, 409);
    await pool.query("INSERT INTO wallet_entries (user_id, amount, kind) VALUES ($1, 100, 'welcome')", [ids.customer]);
    const online = (await order({ useWallet: true, paymentMethod: 'online' })).data.id;
    assert.equal((await customer('POST', `/orders/${online}/payment`)).data.amount, 24900, 'Razorpay takes only the rest');
  } finally { razorpay.close(); }
});
