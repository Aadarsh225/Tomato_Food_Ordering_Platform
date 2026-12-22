import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), customer = browser(), agent = browser();
let cart, agentId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { name: 'Riya Das', email: 'riya@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  ({ id: agentId } = (await agent('POST', '/auth/signup', { name: 'Imran', email: 'imran@example.com', phone: '9876543212', password: 'password1', role: 'agent', vehicle: 'Scooter' })).data);
  await admin('PATCH', `/admin/agents/${agentId}`, { status: 'active' });
  const address = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data;
  const [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  const dish = (await customer('GET', `/restaurants/${restaurantId}`)).data.menu.find((d) => d.name === 'Penne Arrabbiata');
  cart = { restaurantId, items: [{ id: dish.id, quantity: 1 }], addressId: address.id };
});

// An order already on its way with the agent, paid or cash.
async function onTheWay(paid) {
  const { total } = (await customer('POST', '/orders/quote', cart)).data;
  const { id } = (await customer('POST', '/orders', { ...cart, total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') })).data;
  await pool.query("UPDATE orders SET status = 'picked_up', agent_id = $2, payment_status = $3 WHERE id = $1", [id, agentId, paid ? 'paid' : 'pending']);
  return id;
}
const note = async (title, like = '%') => {
  for (let i = 0; i < 50; i++) {
    const [row] = (await pool.query('SELECT body FROM notifications WHERE title = $1 AND body LIKE $2', [title, like])).rows;
    if (row) return row.body;
    await new Promise((done) => setTimeout(done, 20));
  }
};
const waitedLongEnough = (id) => pool.query("UPDATE orders SET waiting_since = now() - interval '11 minutes' WHERE id = $1", [id]);

test('the agent waits 10 minutes for a customer who does not answer, then a cash order counts as refused', async () => {
  const id = await onTheWay(false);
  assert.equal((await agent('POST', `/agent/orders/${id}/undelivered`)).status, 409, 'must wait first');
  assert.equal((await agent('POST', `/agent/orders/${id}/not-answering`)).status, 204);
  assert.equal((await agent('POST', `/agent/orders/${id}/not-answering`)).status, 409, 'already waiting');
  assert.match(await note('Your delivery agent is at your door'), /within 10 minutes/);
  const mine = (await customer('GET', `/orders/${id}`)).data;
  assert.ok(mine.waiting_since);
  const job = (await agent('GET', '/agent')).data.delivery;
  assert.equal(Date.parse(job.can_return_at) - Date.parse(mine.waiting_since), 10 * 60_000);
  assert.equal((await agent('POST', `/agent/orders/${id}/undelivered`)).status, 409, 'too soon');

  await waitedLongEnough(id);
  assert.equal((await agent('POST', `/agent/orders/${id}/undelivered`)).status, 204);
  const { rows: [done] } = await pool.query('SELECT o.status, o.cancel_reason, u.cod_refusals FROM orders o JOIN users u ON u.id = o.customer_id WHERE o.id = $1', [id]);
  assert.deepEqual(done, { status: 'cancelled', cancel_reason: 'The customer could not be reached at the door', cod_refusals: 1 });
});

test('a paid order that could not be delivered is not refunded, and a customer who answers in time still gets the food', async () => {
  const paid = await onTheWay(true);
  await agent('POST', `/agent/orders/${paid}/not-answering`);
  await waitedLongEnough(paid);
  assert.equal((await agent('POST', `/agent/orders/${paid}/undelivered`)).status, 204);
  const { rows: [done] } = await pool.query("SELECT status, payment_status, (SELECT count(*)::int FROM wallet_entries WHERE kind = 'refund') AS refunds FROM orders WHERE id = $1", [paid]);
  assert.deepEqual(done, { status: 'cancelled', payment_status: 'paid', refunds: 0 });
  assert.match(await note('We could not deliver your order', '%refunded%') ?? '', /are not refunded/);

  const answered = await onTheWay(false);
  await agent('POST', `/agent/orders/${answered}/not-answering`);
  const { delivery_code: code } = (await customer('GET', `/orders/${answered}`)).data;
  assert.equal((await agent('POST', `/agent/orders/${answered}/deliver`, { code })).status, 204);
});
