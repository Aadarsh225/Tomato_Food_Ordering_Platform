import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), customer = browser(), imran = browser(), other = browser();
const person = { phone: '9876543210', password: 'password1' };
let cart, customerId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  customerId = (await customer('POST', '/auth/signup', { ...person, name: 'Asha', email: 'asha@example.com', role: 'customer' })).data.id;
  for (const [call, name] of [[imran, 'imran'], [other, 'ravi']]) {
    const { id } = (await call('POST', '/auth/signup', { ...person, name, email: `${name}@example.com`, role: 'agent', vehicle: 'Scooter' })).data;
    await admin('PATCH', `/admin/agents/${id}`, { status: 'active' });
    await call('PUT', '/agent/online', { online: true });
  }
  const addressId = (await customer('POST', '/addresses', { label: 'Home', line: '1 Main Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
  const [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  const dish = (await customer('GET', `/restaurants/${restaurantId}`)).data.menu.find((d) => !d.sizes?.length);
  cart = { restaurantId, items: [{ id: dish.id, quantity: 1 }], addressId };
});

async function place(paymentMethod = 'cod') {
  const { total } = (await customer('POST', '/orders/quote', cart)).data;
  return customer('POST', '/orders', { ...cart, total, paymentMethod, requestId: randomBytes(16).toString('hex') });
}
async function onTheWay() {
  const { data: { id } } = await place();
  for (const status of ['confirmed', 'preparing', 'ready']) await admin('POST', `/admin/orders/${id}/status`, { status });
  assert.equal((await imran('POST', `/agent/orders/${id}/accept`)).status, 204);
  return id;
}
const refuse = (id, agent = imran) => agent('POST', `/agent/orders/${id}/refused`);
const cashAllowed = async () => (await customer('GET', '/orders/payment-options')).data.cod;

test('two cash orders refused at the door turn off cash on delivery until an admin allows it', async () => {
  assert.equal(await cashAllowed(), true);
  const first = await onTheWay();
  assert.equal((await refuse(first)).status, 409, 'not picked up yet');
  await imran('POST', `/agent/orders/${first}/pickup`);
  assert.equal((await refuse(first, other)).status, 404, 'another agent');
  assert.equal((await refuse(first)).status, 204);
  const { rows: [o] } = await pool.query('SELECT status, cancel_reason FROM orders WHERE id = $1', [first]);
  assert.deepEqual(o, { status: 'cancelled', cancel_reason: 'The order was refused at the door' });
  assert.equal((await refuse(first)).status, 409, 'once');
  assert.equal(await cashAllowed(), true, 'one refusal is allowed');
  // The note is saved in the background, so wait for it.
  let note;
  for (let i = 0; i < 50 && !note; i++) {
    [note] = (await pool.query("SELECT body FROM notifications WHERE user_id = $1 AND body LIKE '%If another cash order is refused%'", [customerId])).rows;
    if (!note) await new Promise((done) => setTimeout(done, 20));
  }
  assert.ok(note, 'the customer was told');

  const second = await onTheWay();
  await imran('POST', `/agent/orders/${second}/pickup`);
  assert.equal((await refuse(second)).status, 204);
  assert.equal(await cashAllowed(), false);
  const cash = await place('cod');
  assert.equal(cash.status, 409);
  assert.match(cash.data.error, /Cash on delivery is turned off/);
  assert.equal((await place('online')).status, 201, 'online still works');
  assert.equal((await admin('GET', '/admin/customers?q=asha')).data[0].cod_refusals, 2);

  assert.equal((await customer('POST', `/admin/customers/${customerId}/allow-cash`)).status, 403);
  assert.equal((await admin('POST', '/admin/customers/99999/allow-cash')).status, 404);
  assert.equal((await admin('POST', `/admin/customers/${customerId}/allow-cash`)).status, 204);
  assert.equal(await cashAllowed(), true);
  assert.equal((await place('cod')).status, 201);
});

test('a paid order cannot be marked as refused', async () => {
  const id = await onTheWay();
  await imran('POST', `/agent/orders/${id}/pickup`);
  await pool.query("UPDATE orders SET payment_status = 'paid' WHERE id = $1", [id]);
  assert.equal((await refuse(id)).status, 409);
});
