import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), customer = browser(), agent = browser();
let agentId, restaurantId, addressId, items;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  const person = { phone: '9876543210', password: 'password1' };
  await customer('POST', '/auth/signup', { ...person, name: 'Riya', email: 'c@example.com', role: 'customer' });
  agentId = (await agent('POST', '/auth/signup', { ...person, name: 'Sonu', email: 'a@example.com', role: 'agent', vehicle: 'Scooter' })).data.id;
  await admin('PATCH', `/admin/agents/${agentId}`, { status: 'active' });
  addressId = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
  restaurantId = (await customer('GET', '/restaurants?q=forno')).data[0].id;
  items = [{ id: (await customer('GET', `/restaurants/${restaurantId}`)).data.menu[0].id, quantity: 1 }];
});

async function confirmed() {
  const { total } = (await customer('POST', '/orders/quote', { restaurantId, items, addressId })).data;
  const { data } = await customer('POST', '/orders', { restaurantId, items, addressId, total, paymentMethod: 'online', requestId: randomBytes(16).toString('hex') });
  await customer('POST', `/orders/${data.id}/payment/confirm`);
  await admin('POST', `/admin/orders/${data.id}/status`, { status: 'confirmed' });
  return data.id;
}
const offeredTo = async (id) => (await pool.query('SELECT offered_to FROM orders WHERE id = $1', [id])).rows[0].offered_to;

test('an agent on a break is offered nothing until it ends', async () => {
  assert.equal((await agent('PUT', '/agent/break', { minutes: 15 })).status, 409, 'only while online');
  await agent('PUT', '/agent/online', { online: true });
  await agent('PUT', '/agent/position', { lat: 20.291, lng: 85.846 });
  assert.equal((await agent('PUT', '/agent/break', { minutes: 45 })).status, 400);

  const before = await confirmed();
  assert.equal(await offeredTo(before), agentId);
  assert.equal((await agent('PUT', '/agent/break', { minutes: 15 })).status, 204);
  const { data: home } = await agent('GET', '/agent');
  assert.ok(Date.parse(home.break_until) > Date.now() + 14 * 60_000);
  assert.deepEqual(home.offers, [], 'nothing on offer during a break');
  const [{ offer_expires_at: expires }] = (await pool.query('SELECT offer_expires_at FROM orders WHERE id = $1', [before])).rows;
  assert.ok(Date.parse(expires) <= Date.now() + 1000, 'the order offered to them goes to someone else');
  assert.equal((await agent('POST', `/agent/orders/${before}/accept`)).status, 409);

  const during = await confirmed();
  assert.equal(await offeredTo(during), null, 'a new order is not offered to them');
  const listed = (await admin('GET', '/admin/agents')).data.find((a) => a.id === agentId);
  assert.ok(listed.break_until);

  assert.equal((await agent('DELETE', '/agent/break')).status, 204);
  assert.equal((await agent('GET', '/agent')).data.break_until, null);
  assert.ok((await agent('GET', '/agent')).data.offers.length > 0, 'orders show again');
  assert.equal((await agent('POST', `/agent/orders/${during}/accept`)).status, 204);
  assert.equal((await agent('PUT', '/agent/break', { minutes: 15 })).status, 409, 'not during a delivery');
});

test('a break that has run out ends by itself, and going offline ends it', async () => {
  await pool.query("UPDATE orders SET status = 'delivered', delivered_at = now() WHERE agent_id = $1", [agentId]);
  await agent('PUT', '/agent/break', { minutes: 30 });
  await pool.query("UPDATE users SET break_until = now() - interval '1 minute' WHERE id = $1", [agentId]);
  assert.equal((await agent('GET', '/agent')).data.break_until, null);
  await agent('PUT', '/agent/break', { minutes: 30 });
  await agent('PUT', '/agent/online', { online: false });
  assert.equal((await pool.query('SELECT break_until FROM users WHERE id = $1', [agentId])).rows[0].break_until, null);
});
