import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), customer = browser();
let cart;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  const address = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data;
  const [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  const dish = (await customer('GET', `/restaurants/${restaurantId}`)).data.menu.find((d) => d.name === 'Penne Arrabbiata');
  cart = { restaurantId, items: [{ id: dish.id, quantity: 1 }], addressId: address.id };
});

const place = async (extra = {}) => {
  const { total } = (await customer('POST', '/orders/quote', { ...cart, ...extra })).data;
  return (await customer('POST', '/orders', { ...cart, total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex'), ...extra })).data.id;
};
// Puts the order on the road with its promise the given minutes ago, then an admin marks it delivered.
const deliverLate = async (id, minutes) => {
  await pool.query(`UPDATE orders SET status = 'picked_up', promised_by = now() - make_interval(mins => $2) WHERE id = $1`, [id, minutes]);
  assert.equal((await admin('POST', `/admin/orders/${id}/complete`)).status, 204);
};
const wallet = async () => (await pool.query("SELECT coalesce(sum(amount), 0)::int AS sum FROM wallet_entries WHERE kind = 'late'")).rows[0].sum;

test('a delivery order promises a time from the restaurant\'s usual time; takeaway promises none', async () => {
  const id = await place();
  const order = (await customer('GET', `/orders/${id}`)).data;
  const minutes = (Date.parse(order.promised_by) - Date.parse(order.created_at)) / 60_000;
  assert.ok(Math.abs(minutes - order.eta_minutes) < 1, `${minutes} vs ${order.eta_minutes}`);
  assert.equal(order.late_credit, 50);
  assert.equal(order.late_refund, null);
  const pickup = await place({ pickup: true, addressId: undefined });
  assert.equal((await customer('GET', `/orders/${pickup}`)).data.promised_by, null);
});

test('more than 10 minutes late earns ₹50 once, with a note; a little late earns nothing', async () => {
  await deliverLate(await place(), 5);
  assert.equal(await wallet(), 0);

  const id = await place();
  await deliverLate(id, 11);
  assert.equal(await wallet(), 50);
  assert.equal((await customer('GET', `/orders/${id}`)).data.late_refund, 50);
  let note;
  for (let i = 0; i < 50 && !note; i++) {
    [note] = (await pool.query("SELECT body, url FROM notifications WHERE title = 'Sorry your order was late'")).rows;
    if (!note) await new Promise((done) => setTimeout(done, 20));
  }
  assert.deepEqual(note, { body: 'It arrived more than 10 minutes after the time we promised, so ₹50 is in your wallet.', url: `/orders/${id}` });

  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const csv = (await admin('GET', `/admin/reports/ontime?from=${today}&to=${today}`)).data;
  assert.match(csv, /Restaurant,Forno Rosso,2,1,50\r\n/);
});
