import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { startFakeRazorpay } from './fake-services.js';
import { checkPayments } from './payments.js';

const customer = browser(), stranger = browser(), admin = browser(), kitchen = browser();
let razorpay, cart, demoId;

before(async () => {
  const person = { name: 'Riya Das', phone: '9876543210', password: 'password1' };
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { ...person, email: 'c@example.com', role: 'customer' });
  await stranger('POST', '/auth/signup', { ...person, email: 's@example.com', role: 'customer' });
  const addressId = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
  const restaurantId = (await customer('GET', '/restaurants?q=forno')).data[0].id;
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, { ...person, email: 'k@example.com' });
  await kitchen('POST', '/auth/login', { email: 'k@example.com', password: 'password1' });
  cart = { restaurantId, items: [{ id: (await customer('GET', `/restaurants/${restaurantId}`)).data.menu[0].id, quantity: 1 }], addressId, total: 354, paymentMethod: 'online' };
  assert.deepEqual((await customer('GET', '/orders/payment-options')).data, { online: 'demo', isTest: false, cod: true });
  demoId = await place();
});
after(() => razorpay.close());
beforeEach(async () => {
  if (!razorpay) return;
  await pool.query('DELETE FROM orders');
  Object.assign(razorpay, { refunds: [], captures: [], isDown: false });
});

const place = async (extra) => (await customer('POST', '/orders', { ...cart, requestId: randomBytes(16).toString('hex'), ...extra })).data.id;
const open = (id, call = customer) => call('POST', `/orders/${id}/payment`);
const confirm = (id, body, call = customer) => call('POST', `/orders/${id}/payment/confirm`, body).then((r) => r.status);
const row = async (id) => (await pool.query('SELECT * FROM orders WHERE id = $1', [id])).rows[0];
const inKitchen = async () => (await kitchen('GET', '/kitchen')).data.orders.length + (await kitchen('GET', '/kitchen/history')).data.length;
const makeOld = (id) => pool.query("UPDATE orders SET created_at = now() - interval '16 minutes' WHERE id = $1", [id]);

// Runs first, while no keys are set.
test('a demo payment places the order, and stops working once Razorpay is set up', async () => {
  assert.deepEqual([(await row(demoId)).status, (await row(demoId)).gateway, await inKitchen()], ['awaiting_payment', 'demo', 0]);
  assert.equal(await confirm(demoId, undefined, stranger), 404);
  assert.equal(await confirm(demoId), 204);
  assert.equal(await confirm(demoId), 204, 'repeating is harmless');
  assert.deepEqual([(await row(demoId)).status, (await row(demoId)).payment_status, await inKitchen()], ['placed', 'paid', 1]);
  assert.equal((await pool.query('SELECT 1 FROM order_events WHERE order_id = $1', [demoId])).rowCount, 1);
  assert.equal((await customer('POST', `/orders/${demoId}/cancel`)).status, 204);
  assert.equal((await row(demoId)).payment_status, 'refunded');
  assert.equal(await confirm(demoId), 409);

  const [old, fresh] = [await place(), await place()];
  await makeOld(old);
  await checkPayments();
  assert.deepEqual([(await row(old)).status, (await row(fresh)).status], ['cancelled', 'awaiting_payment']);
  assert.equal(await confirm(old), 409);

  razorpay = await startFakeRazorpay();
  assert.equal(await confirm(fresh), 409);
  assert.equal((await row(fresh)).status, 'awaiting_payment');
});

test('an order reaches the restaurant only once it is paid', async () => {
  const id = await place();
  assert.equal((await row(id)).status, 'awaiting_payment');
  assert.equal(await inKitchen(), 0);
  assert.equal((await open(id, stranger)).status, 404);
  const { data } = await open(id);
  assert.deepEqual([data.key, data.amount, data.currency], ['rzp_test_fake', 35400, 'INR']);
  assert.ok(!JSON.stringify(data).includes('test-secret'));
  assert.equal((await open(id)).data.order_id, data.order_id, 'the same payment when opened again');

  const paid = razorpay.pay(data.order_id);
  assert.equal(await confirm(id, paid, stranger), 404);
  assert.equal(await confirm(id, paid), 204);
  assert.equal(await confirm(id, paid), 204, 'repeating is harmless');
  const order = await row(id);
  assert.deepEqual([order.status, order.payment_status, order.gateway_payment_id], ['placed', 'paid', paid.paymentId]);
  assert.equal(razorpay.captures.length, 1);
  assert.equal(await inKitchen(), 1);
  assert.equal((await pool.query("SELECT 1 FROM order_events WHERE order_id = $1 AND status = 'placed'", [id])).rowCount, 1);
});

test('false, failed and mismatched payments are refused', async () => {
  const id = await place();
  const { data: { order_id: orderId } } = await open(id);
  const good = razorpay.pay(orderId);
  for (const bad of [undefined, {}, { paymentId: good.paymentId }, { ...good, signature: 'a'.repeat(64) }, { ...good, paymentId: 'pay_x/../y' }, { ...good, signature: [1] }]) {
    assert.equal(await confirm(id, bad), 400, JSON.stringify(bad));
  }
  assert.equal(await confirm(id, razorpay.pay(orderId, { amount: 100 })), 409, 'too little');
  assert.equal(await confirm(id, razorpay.pay(orderId, { status: 'failed' })), 409);
  // A real payment for a cheap order cannot be used for this one.
  const other = await place();
  const { data: { order_id: otherOrder } } = await open(other);
  assert.equal(await confirm(id, razorpay.pay(otherOrder)), 400);
  assert.equal((await row(id)).status, 'awaiting_payment');
});

test('a payment made just before the tab closed is found', async () => {
  const [first, second] = [await place(), await place()];
  razorpay.pay((await open(first)).data.order_id);
  assert.deepEqual((await open(first)).data, { paid: true });
  razorpay.pay((await open(second)).data.order_id, { status: 'captured' });
  await makeOld(second);
  await checkPayments();
  assert.equal((await row(second)).status, 'placed');
});

test('an unpaid order is cancelled after 15 minutes, but not while Razorpay is unreachable', async () => {
  const [opened, never, fresh] = [await place(), await place(), await place()];
  await open(opened);
  await makeOld(opened);
  await makeOld(never);
  assert.equal((await open(opened)).status, 409);
  razorpay.isDown = true;
  await checkPayments();
  assert.deepEqual([(await row(opened)).status, (await row(never)).status], ['awaiting_payment', 'cancelled']);
  assert.equal((await open(fresh)).status, 502);
  razorpay.isDown = false;
  await checkPayments();
  assert.deepEqual([(await row(opened)).status, (await row(fresh)).status], ['cancelled', 'awaiting_payment']);
  assert.equal((await row(opened)).payment_status, 'pending', 'nothing to refund');
  assert.equal(await inKitchen(), 0);
});

test('cancelling a paid order refunds it once', async () => {
  const id = await place();
  await confirm(id, razorpay.pay((await open(id)).data.order_id));
  await kitchen('POST', `/kitchen/orders/${id}/reject`, { reason: 'A dish has run out' });
  assert.equal((await row(id)).payment_status, 'refund_due');
  razorpay.isDown = true;
  await checkPayments();
  assert.equal((await row(id)).payment_status, 'refund_due', 'kept for later');
  razorpay.isDown = false;
  await checkPayments();
  assert.equal((await row(id)).payment_status, 'refunded');
  // As if saving the refund had failed.
  await pool.query("UPDATE orders SET payment_status = 'refund_due' WHERE id = $1", [id]);
  await checkPayments();
  assert.equal(razorpay.refunds.length, 1);
});

test('a payment that arrives after cancelling is returned', async () => {
  const id = await place();
  const paid = razorpay.pay((await open(id)).data.order_id);
  assert.equal((await customer('POST', `/orders/${id}/cancel`)).status, 204);
  assert.equal(await confirm(id, paid), 204);
  await checkPayments();
  const order = await row(id);
  assert.deepEqual([order.status, order.payment_status, razorpay.refunds.length], ['cancelled', 'refunded', 1]);
});

test('cash orders do not use Razorpay', async () => {
  const id = await place({ paymentMethod: 'cod' });
  assert.deepEqual([(await row(id)).status, (await row(id)).gateway], ['placed', null]);
  assert.equal((await open(id)).status, 409);
});
