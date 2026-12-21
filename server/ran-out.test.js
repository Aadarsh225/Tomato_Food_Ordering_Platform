import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { SALES } from './kitchen.js';

const admin = browser(), customer = browser(), stranger = browser(), kitchen = browser();
const person = { phone: '9876543210', password: 'password1' };
let restaurantId, addressId, penne, lemonade;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { ...person, name: 'Asha', email: 'asha@example.com', role: 'customer' });
  await stranger('POST', '/auth/signup', { ...person, name: 'Ben', email: 'ben@example.com', role: 'customer' });
  addressId = (await customer('POST', '/addresses', { label: 'Home', line: '1 Main Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
  const [{ id }] = (await customer('GET', '/restaurants?q=forno')).data;
  restaurantId = id;
  const { menu } = (await customer('GET', `/restaurants/${id}`)).data;
  [penne, lemonade] = ['Penne Arrabbiata', 'Mint Lemonade'].map((name) => menu.find((d) => d.name === name));
  await admin('POST', `/admin/restaurants/${id}/login`, { ...person, name: 'Rosa', email: 'rosa@example.com' });
  await kitchen('POST', '/auth/login', { email: 'rosa@example.com', password: 'password1' });
});

async function order(items) {
  const cart = { restaurantId, items, addressId, paymentMethod: 'cod', couponCode: 'WELCOME50' };
  const { total } = (await customer('POST', '/orders/quote', cart)).data;
  const { data } = await customer('POST', '/orders', { ...cart, total, requestId: randomBytes(16).toString('hex') });
  const { rows: lines } = await pool.query('SELECT id, menu_item_id FROM order_items WHERE order_id = $1', [data.id]);
  return { id: data.id, line: (dish) => lines.find((l) => l.menu_item_id === dish.id).id };
}
const ranOut = (o, lineId) => kitchen('POST', `/kitchen/orders/${o.id}/items/${lineId}/ran-out`);
const wallet = async () => (await pool.query('SELECT coalesce(sum(amount), 0)::int AS n FROM wallet_entries WHERE user_id = (SELECT id FROM users WHERE email = $1)', ['asha@example.com'])).rows[0].n;

test('the customer drops a dish that ran out and gets what they paid for it', async () => {
  const o = await order([{ id: penne.id, quantity: 2 }, { id: lemonade.id, quantity: 1 }]);
  assert.equal((await kitchen('POST', `/kitchen/orders/${o.id}/accept`, { minutes: 15 })).status, 204);

  assert.equal((await ranOut(o, o.line(lemonade))).status, 204);
  assert.equal((await ranOut(o, o.line(lemonade))).status, 409, 'only once');
  assert.equal((await ranOut(o, 999999)).status, 409);
  assert.equal((await pool.query('SELECT is_available FROM menu_items WHERE id = $1', [lemonade.id])).rows[0].is_available, false, 'off the menu');
  // The note is saved in the background, so wait for it.
  let note;
  for (let i = 0; i < 50 && !note; i++) {
    [note] = (await pool.query("SELECT title, url FROM notifications WHERE title = 'Mint Lemonade has run out'")).rows;
    if (!note) await new Promise((done) => setTimeout(done, 20));
  }
  assert.deepEqual(note, { title: 'Mint Lemonade has run out', url: `/orders/${o.id}` });
  const shown = (await customer('GET', `/orders/${o.id}`)).data;
  assert.equal(shown.items.find((i) => i.dish === 'Mint Lemonade').ran_out, 'waiting');
  assert.equal((await kitchen('POST', `/kitchen/orders/${o.id}/ready`)).status, 409, 'waits for the customer');

  assert.equal((await stranger('POST', `/orders/${o.id}/ran-out`, { answer: 'remove' })).status, 404);
  assert.equal((await customer('POST', `/orders/${o.id}/ran-out`, { answer: 'keep' })).status, 400);
  const before = await wallet();
  const { rows: [b] } = await pool.query('SELECT subtotal, deal_discount, discount, gold_discount, tax FROM orders WHERE id = $1', [o.id]);
  const res = await customer('POST', `/orders/${o.id}/ran-out`, { answer: 'remove' });
  assert.equal(res.status, 200);
  const expected = Math.round((99 * (b.subtotal - b.deal_discount - b.discount - b.gold_discount + b.tax)) / b.subtotal);
  assert.ok(b.discount > 0 && expected < 99, 'the coupon discount is shared');
  assert.equal(res.data.refund, expected);
  assert.equal(await wallet(), before + expected);
  assert.equal((await customer('GET', `/orders/${o.id}`)).data.items_refund, expected);
  assert.equal((await customer('POST', `/orders/${o.id}/ran-out`, { answer: 'remove' })).status, 409, 'answered already');
  assert.equal((await kitchen('POST', `/kitchen/orders/${o.id}/ready`)).status, 204);

  const { rows: [{ sales }] } = await pool.query(`SELECT ${SALES} AS sales FROM orders o WHERE o.id = $1`, [o.id]);
  assert.equal(sales, b.subtotal - b.deal_discount - 99, 'the restaurant is not paid for it');
  assert.equal((await kitchen('POST', `/kitchen/orders/${o.id}/items/${o.line(penne)}/ran-out`)).status, 409, 'too late once ready');
  await pool.query('UPDATE menu_items SET is_available = TRUE WHERE id = $1', [lemonade.id]);
});

test('when every dish has run out, the order can only be cancelled', async () => {
  const o = await order([{ id: penne.id, quantity: 1 }]);
  assert.equal((await ranOut(o, o.line(penne))).status, 204);
  const remove = await customer('POST', `/orders/${o.id}/ran-out`, { answer: 'remove' });
  assert.deepEqual([remove.status, remove.data.error], [409, 'Every dish in this order has run out, so it can only be cancelled.']);
  assert.equal((await customer('POST', `/orders/${o.id}/ran-out`, { answer: 'cancel' })).status, 200);
  const { rows: [after] } = await pool.query('SELECT status, cancel_reason, rescue_until FROM orders WHERE id = $1', [o.id]);
  assert.deepEqual(after, { status: 'cancelled', cancel_reason: 'A dish ran out and you cancelled the order', rescue_until: null });
  await pool.query('UPDATE menu_items SET is_available = TRUE WHERE id = $1', [penne.id]);
});

test('an order with a dish that ran out is not offered to others when an admin cancels it', async () => {
  const o = await order([{ id: penne.id, quantity: 1 }, { id: lemonade.id, quantity: 1 }]);
  await kitchen('POST', `/kitchen/orders/${o.id}/accept`, { minutes: 15 });
  await ranOut(o, o.line(lemonade));
  assert.equal((await admin('POST', `/admin/orders/${o.id}/cancel`, { reason: 'Kitchen problem' })).status, 204);
  assert.equal((await pool.query('SELECT rescue_until FROM orders WHERE id = $1', [o.id])).rows[0].rescue_until, null);
});
