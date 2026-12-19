import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), customer = browser(), imran = browser(), sunita = browser();
const person = { name: 'Test Person', phone: '9876543210', password: 'password1' };
const ids = {};
let cart;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { ...person, email: 'c@example.com', role: 'customer' });
  for (const [name, call] of [['imran', imran], ['sunita', sunita]]) {
    ids[name] = (await call('POST', '/auth/signup', { ...person, name, email: `${name}@example.com`, role: 'agent', vehicle: 'Scooter' })).data.id;
    await admin('PATCH', `/admin/agents/${ids[name]}`, { status: 'active' });
  }
  const addressId = (await customer('POST', '/addresses', { label: 'Home', line: '1 Main Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
  const [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  const dish = (await customer('GET', `/restaurants/${restaurantId}`)).data.menu.find((d) => !d.sizes?.length);
  cart = { restaurantId, items: [{ id: dish.id, quantity: 1 }], addressId, paymentMethod: 'cod' };
});

async function order() {
  const { total } = (await customer('POST', '/orders/quote', cart)).data;
  const { data } = await customer('POST', '/orders', { ...cart, total, requestId: randomBytes(16).toString('hex') });
  return data.id;
}
const cashOf = async (call) => (await call('GET', '/agent')).data.cash;

test('an agent holding too much cash gets no cash orders until they deposit it', async () => {
  await imran('PUT', '/agent/online', { online: true });
  assert.deepEqual(await cashOf(imran), { in_hand: 0, limit: 2500 });
  assert.equal((await imran('POST', '/agent/cash/deposit')).status, 409, 'nothing to deposit');

  // Cash collected on earlier deliveries: a cash order counts, an online one does not.
  const [cod, online] = [await order(), await order()];
  await pool.query(`UPDATE orders SET status = 'delivered', delivered_at = now(), agent_id = $1, total = 2600 WHERE id = $2`, [ids.imran, cod]);
  await pool.query(`UPDATE orders SET status = 'delivered', delivered_at = now(), agent_id = $1, payment_method = 'online', total = 900 WHERE id = $2`, [ids.imran, online]);
  assert.equal((await cashOf(imran)).in_hand, 2600);
  assert.equal((await admin('GET', '/admin/agents')).data.find((a) => a.id === ids.imran).cash_in_hand, 2600);

  // A new cash order skips Imran, even though he is the only one online, and he cannot take it.
  const id = await order();
  await admin('POST', `/admin/orders/${id}/status`, { status: 'confirmed' });
  const offered = async () => (await pool.query('SELECT offered_to FROM orders WHERE id = $1', [id])).rows[0].offered_to;
  assert.equal(await offered(), null);
  assert.deepEqual((await imran('GET', '/agent')).data.offers, []);
  const refused = await imran('POST', `/agent/orders/${id}/accept`);
  assert.equal(refused.status, 409);
  assert.match(refused.data.error, /₹2600 in cash/);

  // Prepaid orders still reach him.
  await pool.query(`UPDATE orders SET payment_method = 'online' WHERE id = $1`, [id]);
  assert.deepEqual((await imran('GET', '/agent')).data.offers.map((o) => o.id), [id]);
  await pool.query(`UPDATE orders SET payment_method = 'cod' WHERE id = $1`, [id]);

  // Two deposits at once pay in the cash only once.
  const both = await Promise.all([imran('POST', '/agent/cash/deposit'), imran('POST', '/agent/cash/deposit')]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.equal(both.find((r) => r.status === 200).data.amount, 2600);
  assert.equal((await cashOf(imran)).in_hand, 0);
  assert.deepEqual((await imran('GET', '/agent')).data.offers.map((o) => o.id), [id]);
  assert.equal((await imran('POST', `/agent/orders/${id}/accept`)).status, 204);
});

test('an agent with little cash is still offered cash orders', async () => {
  await sunita('PUT', '/agent/online', { online: true });
  const id = await order();
  await admin('POST', `/admin/orders/${id}/status`, { status: 'confirmed' });
  assert.equal((await pool.query('SELECT offered_to FROM orders WHERE id = $1', [id])).rows[0].offered_to, ids.sunita);
});
