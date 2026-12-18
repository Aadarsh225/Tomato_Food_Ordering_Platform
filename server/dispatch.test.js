import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, beforeEach, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { OFFER_SECONDS, passOnExpiredOffers } from './dispatch.js';
import { agentEarning, deliveryFee } from './pricing.js';

const admin = browser(), customer = browser(), stranger = browser();
const agents = { near: browser(), middle: browser(), unknown: browser() };
const ids = {};
// Forno Rosso is at 20.2903, 85.8462.
const positions = { near: { lat: 20.291, lng: 85.846 }, middle: { lat: 20.31, lng: 85.84 } };
let restaurantId, items, homeId, farId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  const person = { name: 'Test Person', phone: '9876543210', password: 'password1' };
  await customer('POST', '/auth/signup', { ...person, email: 'c@example.com', role: 'customer' });
  await stranger('POST', '/auth/signup', { ...person, email: 's@example.com', role: 'customer' });
  // "unknown" signs up first, so being chosen last is not down to the order of IDs.
  for (const name of ['unknown', 'middle', 'near']) {
    ids[name] = (await agents[name]('POST', '/auth/signup', { ...person, name, email: `${name}@example.com`, role: 'agent', vehicle: 'Scooter' })).data.id;
    await admin('PATCH', `/admin/agents/${ids[name]}`, { status: 'active' });
  }
  const address = { label: 'Home', line: '12 Temple Road', area: 'Patia' };
  homeId = (await customer('POST', '/addresses', { ...address, lat: 20.3, lng: 85.84 })).data.id;
  farId = (await customer('POST', '/addresses', { ...address, lat: 20.355, lng: 85.82 })).data.id;
  restaurantId = (await customer('GET', '/restaurants?q=forno')).data[0].id;
  items = [{ id: (await customer('GET', `/restaurants/${restaurantId}`)).data.menu[0].id, quantity: 1 }];
});

beforeEach(async () => {
  await pool.query('DELETE FROM orders');
  for (const [name, call] of Object.entries(agents)) {
    await call('PUT', '/agent/online', { online: false });
    await call('PUT', '/agent/online', { online: true });
    if (positions[name]) assert.equal((await call('PUT', '/agent/position', positions[name])).status, 204);
  }
});

const quote = async (call, addressId) => (await call('POST', '/orders/quote', { restaurantId, items, addressId })).data;
async function confirmed(addressId = homeId) {
  const { total } = await quote(customer, addressId);
  const { data } = await customer('POST', '/orders', { restaurantId, items, addressId, total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') });
  assert.equal((await admin('POST', `/admin/orders/${data.id}/status`, { status: 'confirmed' })).status, 204);
  return data.id;
}
const row = async (id) => (await pool.query('SELECT * FROM orders WHERE id = $1', [id])).rows[0];
/** The name of the agent being asked, or "everyone". */
const askedNow = async (id) => {
  const { offered_to: agentId } = await row(id);
  return agentId === null ? 'everyone' : Object.keys(ids).find((name) => ids[name] === agentId);
};
const seenBy = async (name) => (await agents[name]('GET', '/agent')).data.offers.map((o) => o.id);
const runOut = async (id) => { await pool.query('UPDATE orders SET offer_expires_at = now() WHERE id = $1', [id]); await passOnExpiredOffers(); };
const act = async (name, id, action, body) => (await agents[name]('POST', `/agent/orders/${id}/${action}`, body)).status;

test('an order is offered to the nearest agent, then the next, then everyone', async () => {
  const id = await confirmed();
  assert.equal(await askedNow(id), 'near');
  const [offer] = (await agents.near('GET', '/agent')).data.offers;
  assert.ok(offer.seconds_left > OFFER_SECONDS - 5 && offer.seconds_left <= OFFER_SECONDS);
  assert.equal(offer.is_direct, false);
  assert.ok(offer.pickup_km < 0.2);
  assert.deepEqual(await seenBy('middle'), []);

  await passOnExpiredOffers();
  assert.equal(await askedNow(id), 'near', 'still has time');
  await runOut(id);
  assert.equal(await askedNow(id), 'middle');
  assert.equal(await act('near', id, 'accept'), 409, 'too late');
  assert.equal(await act('middle', id, 'reject'), 204);
  assert.equal(await askedNow(id), 'unknown', 'no known position comes last');
  await runOut(id);
  assert.equal(await askedNow(id), 'everyone');

  // Those who missed it get another chance; the one who said no does not.
  assert.deepEqual([await seenBy('near'), await seenBy('middle'), await seenBy('unknown')], [[id], [], [id]]);
  const [order] = (await admin('GET', '/admin/orders')).data.orders;
  assert.deepEqual([order.rejected_by, order.missed_by], [['middle'], ['near', 'unknown']]);
  assert.equal(await act('near', id, 'reject'), 204);
  assert.deepEqual(await seenBy('near'), []);
  assert.equal(await act('unknown', id, 'accept'), 204);
});

test('agents who are busy or already being asked are skipped', async () => {
  const first = await confirmed();
  const second = await confirmed();
  assert.deepEqual([await askedNow(first), await askedNow(second)], ['near', 'middle']);
  assert.equal(await act('near', first, 'accept'), 204);
  await act('middle', second, 'reject');
  assert.equal(await askedNow(second), 'unknown');
});

test('orders confirmed at the same moment go to different agents', async () => {
  const orders = [];
  for (let i = 0; i < 3; i++) {
    const { total } = await quote(customer, homeId);
    orders.push((await customer('POST', '/orders', { restaurantId, items, addressId: homeId, total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') })).data.id);
  }
  await Promise.all(orders.map((id) => admin('POST', `/admin/orders/${id}/status`, { status: 'confirmed' })));
  const asked = [];
  for (const id of orders) asked.push(await askedNow(id));
  assert.deepEqual(asked.sort(), ['middle', 'near', 'unknown']);
});

test('going offline passes the offer on and forgets the position', async () => {
  const id = await confirmed();
  await agents.near('PUT', '/agent/online', { online: false });
  await passOnExpiredOffers();
  assert.equal(await askedNow(id), 'middle');
  const { rows } = await pool.query('SELECT lat, lng FROM users WHERE id = $1', [ids.near]);
  assert.deepEqual(rows[0], { lat: null, lng: null });
  assert.equal((await agents.near('PUT', '/agent/position', positions.near)).status, 409);
  assert.equal((await customer('PUT', '/agent/position', positions.near)).status, 403);
});

test('an offer made by an admin does not run out, and expired offers on finished orders are dropped', async () => {
  const id = await confirmed();
  await admin('POST', `/admin/orders/${id}/offer`, { agentId: ids.unknown });
  assert.equal((await row(id)).offer_expires_at, null);
  const [offer] = (await agents.unknown('GET', '/agent')).data.offers;
  assert.deepEqual([offer.is_direct, offer.seconds_left], [true, null]);
  const other = await confirmed();
  await admin('POST', `/admin/orders/${other}/cancel`, { reason: 'Testing' });
  const { offered_to, offer_expires_at } = await row(other);
  assert.deepEqual([offered_to, offer_expires_at], [null, null]);
});

test('with nobody online an order stays open, and whoever comes online sees it', async () => {
  for (const call of Object.values(agents)) await call('PUT', '/agent/online', { online: false });
  const id = await confirmed();
  assert.equal(await askedNow(id), 'everyone');
  await agents.middle('PUT', '/agent/online', { online: true });
  assert.deepEqual(await seenBy('middle'), [id]);
});

test('the fee and the pay grow after 3 km', () => {
  assert.deepEqual([null, 0, 3, 3.1, 4, 4.1, 7.7].map(deliveryFee), [35, 35, 35, 41, 41, 47, 65]);
  assert.deepEqual([null, 3, 3.1, 7.7].map(agentEarning), [40, 40, 46, 70]);
});

test('the bill, the offer and the agent’s pay all use the distance', async () => {
  const bill = await quote(customer, farId);
  assert.deepEqual([bill.distance_km, bill.delivery_fee, bill.total], [7.7, 65, 384]);
  assert.equal((await quote(stranger, farId)).distance_km, null, 'someone else’s address');
  assert.equal((await quote(browser(), farId)).distance_km, null, 'a visitor');
  assert.equal((await customer('POST', '/orders', { restaurantId, items, addressId: farId, total: 354, paymentMethod: 'cod', requestId: 'c'.repeat(32) })).status, 409);

  const id = await confirmed(farId);
  assert.equal((await agents.near('GET', '/agent')).data.offers[0].earning, 70);
  await act('near', id, 'accept');
  for (const status of ['preparing', 'ready']) await admin('POST', `/admin/orders/${id}/status`, { status });
  await act('near', id, 'pickup');
  const { data: order } = await customer('GET', `/orders/${id}`);
  assert.equal(order.distance_km, 7.7);
  assert.equal(await act('near', id, 'deliver', { code: order.delivery_code }), 204);
  const { data } = await agents.near('GET', '/agent');
  assert.equal(data.history[0].agent_earning, 70);
  assert.deepEqual(data.position, { lat: 20.355, lng: 85.82 }, 'now at the customer’s door');
});
