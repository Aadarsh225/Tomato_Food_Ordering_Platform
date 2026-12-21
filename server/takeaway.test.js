import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), customer = browser(), kitchen = browser(), agent = browser();
const owner = { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' };
let restaurantId, cart;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  const { id: agentId } = (await agent('POST', '/auth/signup', { name: 'Imran', email: 'imran@example.com', phone: '9876543212', password: 'password1', role: 'agent', vehicle: 'Scooter' })).data;
  await admin('PATCH', `/admin/agents/${agentId}`, { status: 'active' });
  await agent('PUT', '/agent/online', { online: true });
  [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, owner);
  await kitchen('POST', '/auth/login', owner);
  const dish = (await customer('GET', `/restaurants/${restaurantId}`)).data.menu.find((d) => d.name === 'Penne Arrabbiata');
  cart = { restaurantId, items: [{ id: dish.id, quantity: 1 }], pickup: true };
});

const place = async (extra = {}) => {
  const { total } = (await customer('POST', '/orders/quote', { ...cart, ...extra })).data;
  return customer('POST', '/orders', { ...cart, total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex'), ...extra });
};

test('a takeaway order has no address, delivery fee, tip or agent, and is handed over with the code', async () => {
  const bill = (await customer('POST', '/orders/quote', { ...cart, tip: 50 })).data;
  assert.deepEqual([bill.pickup, bill.delivery_fee, bill.tip, bill.distance_km], [true, 0, 0, null]);
  assert.ok(!bill.fees.some((f) => /night|Rain/.test(f.name)), 'no fees for an agent');
  assert.equal((await place({ instructions: ['door'] })).status, 400);

  const { status, data: { id } } = await place();
  assert.equal(status, 201);
  const mine = (await customer('GET', `/orders/${id}`)).data;
  assert.deepEqual([mine.pickup, mine.address, mine.restaurant_area], [true, 'Pickup at the restaurant', 'Saheed Nagar']);

  await kitchen('POST', `/kitchen/orders/${id}/accept`, { minutes: 10 });
  assert.equal((await pool.query('SELECT offered_to FROM orders WHERE id = $1', [id])).rows[0].offered_to, null, 'never offered to an agent');
  assert.deepEqual((await agent('GET', '/agent')).data.offers, []);
  assert.equal((await agent('POST', `/agent/orders/${id}/accept`)).status, 409);
  const agentId = (await pool.query("SELECT id FROM users WHERE role = 'agent'")).rows[0].id;
  assert.equal((await admin('POST', `/admin/orders/${id}/offer`, { agentId })).status, 409);

  const code = mine.delivery_code;
  assert.equal((await kitchen('POST', `/kitchen/orders/${id}/collected`, { code })).status, 409, 'not ready yet');
  await kitchen('POST', `/kitchen/orders/${id}/ready`);
  const ticket = (await kitchen('GET', '/kitchen')).data.orders.find((o) => o.id === id);
  assert.deepEqual([ticket.pickup, ticket.collect], [true, mine.total]);
  const wrong = code === '0000' ? '1111' : '0000';
  const miss = await kitchen('POST', `/kitchen/orders/${id}/collected`, { code: wrong });
  assert.deepEqual([miss.status, miss.data.error], [409, 'That code is wrong. 4 tries left.']);
  assert.equal((await kitchen('POST', `/kitchen/orders/${id}/collected`, { code })).status, 204);
  const { rows: [done] } = await pool.query('SELECT status, payment_status, agent_id FROM orders WHERE id = $1', [id]);
  assert.deepEqual(done, { status: 'delivered', payment_status: 'paid', agent_id: null });

  let note;
  for (let i = 0; i < 50 && !note; i++) {
    [note] = (await pool.query("SELECT body FROM notifications WHERE title = 'Your order is ready to collect'")).rows;
    if (!note) await new Promise((done) => setTimeout(done, 20));
  }
  assert.equal(note?.body, `Show code ${code} at Forno Rosso.`);
});

test('an admin can mark a ready takeaway order collected when the code is lost', async () => {
  const { data: { id } } = await place();
  await kitchen('POST', `/kitchen/orders/${id}/accept`, { minutes: 10 });
  assert.equal((await admin('POST', `/admin/orders/${id}/complete`)).status, 409, 'not ready yet');
  await kitchen('POST', `/kitchen/orders/${id}/ready`);
  assert.equal((await admin('POST', `/admin/orders/${id}/complete`)).status, 204);
});
