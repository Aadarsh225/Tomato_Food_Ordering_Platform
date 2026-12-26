import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { BICYCLE_SLOWER, RIDE_MINUTES_PER_KM } from './schedule.js';
import { checkPapers } from './documents.js';
import { goOffline } from './dispatch.js';

const admin = browser(), customer = browser(), bike = browser(), scooter = browser();
const ids = {};
let restaurantId, items, nearId, farId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  const person = { phone: '9876543210', password: 'password1' };
  await customer('POST', '/auth/signup', { ...person, name: 'Riya', email: 'c@example.com', role: 'customer' });
  ids.bike = (await bike('POST', '/auth/signup', { ...person, name: 'Bina', email: 'bike@example.com', role: 'agent', vehicle: 'Bicycle' })).data.id;
  ids.scooter = (await scooter('POST', '/auth/signup', { ...person, name: 'Sonu', email: 'scooter@example.com', role: 'agent', vehicle: 'Scooter' })).data.id;
  const address = { label: 'Home', line: '12 Temple Road', area: 'Patia' };
  // Forno Rosso is at 20.2903, 85.8462: the first is about 1 km away, the second about 8 km.
  nearId = (await customer('POST', '/addresses', { ...address, lat: 20.3, lng: 85.84 })).data.id;
  farId = (await customer('POST', '/addresses', { ...address, lat: 20.355, lng: 85.82 })).data.id;
  restaurantId = (await customer('GET', '/restaurants?q=forno')).data[0].id;
  items = [{ id: (await customer('GET', `/restaurants/${restaurantId}`)).data.menu[0].id, quantity: 1 }];
});

async function confirmed(addressId) {
  const { total } = (await customer('POST', '/orders/quote', { restaurantId, items, addressId })).data;
  const { data } = await customer('POST', '/orders', { restaurantId, items, addressId, total, paymentMethod: 'online', requestId: randomBytes(16).toString('hex') });
  await customer('POST', `/orders/${data.id}/payment/confirm`);
  assert.equal((await admin('POST', `/admin/orders/${data.id}/status`, { status: 'confirmed' })).status, 204);
  return data.id;
}
const offeredTo = async (id) => (await pool.query('SELECT offered_to FROM orders WHERE id = $1', [id])).rows[0].offered_to;
const offers = async (call) => (await call('GET', '/agent')).data.offers.map((o) => o.id);

test('a bicycle needs no licence or registration, but a scooter does', async () => {
  process.env.AGENT_DOCUMENTS_OPTIONAL = '0';
  try {
    assert.equal((await admin('PATCH', `/admin/agents/${ids.scooter}`, { status: 'active' })).status, 409);
    assert.equal((await admin('PATCH', `/admin/agents/${ids.bike}`, { status: 'active' })).status, 200);
    assert.equal((await bike('PUT', '/agent/online', { online: true })).status, 204);
    await checkPapers(goOffline);
    assert.equal((await pool.query('SELECT is_online FROM users WHERE id = $1', [ids.bike])).rows[0].is_online, true, 'the regular check leaves a bicycle online');

    assert.equal((await bike('PUT', '/agent/vehicle', { vehicle: 'Scooter' })).status, 409, 'only while offline');
    await bike('PUT', '/agent/online', { online: false });
    assert.equal((await bike('PUT', '/agent/vehicle', { vehicle: 'Car' })).status, 400);
    assert.equal((await bike('PUT', '/agent/vehicle', { vehicle: 'Scooter' })).status, 204);
    assert.equal((await bike('GET', '/auth/me')).data.vehicle, 'Scooter');
    assert.equal((await bike('PUT', '/agent/online', { online: true })).status, 409, 'now the papers are needed');
    assert.equal((await bike('PUT', '/agent/vehicle', { vehicle: 'Bicycle' })).status, 204);
  } finally {
    process.env.AGENT_DOCUMENTS_OPTIONAL = '1';
  }
});

test('a bicycle is offered short trips only, and its ride is slower', async () => {
  await admin('PATCH', `/admin/agents/${ids.scooter}`, { status: 'active' });
  for (const [call, position] of [[bike, { lat: 20.291, lng: 85.846 }], [scooter, { lat: 20.31, lng: 85.84 }]]) {
    assert.equal((await call('PUT', '/agent/online', { online: true })).status, 204);
    assert.equal((await call('PUT', '/agent/position', position)).status, 204);
  }
  const far = await confirmed(farId);
  assert.equal(await offeredTo(far), ids.scooter, 'the nearer bicycle is passed over');
  await pool.query('UPDATE orders SET offered_to = NULL, offer_expires_at = NULL WHERE id = $1', [far]);
  assert.ok(!(await offers(bike)).includes(far), 'not even once open to everyone');
  assert.ok((await offers(scooter)).includes(far));
  const refused = await bike('POST', `/agent/orders/${far}/accept`);
  assert.equal(refused.status, 409);
  assert.match(refused.data.error, /too long for a bicycle/);

  const near = await confirmed(nearId);
  assert.equal(await offeredTo(near), ids.bike);
  const before = (await customer('GET', `/orders/${near}`)).data.eta_minutes;
  assert.equal((await bike('POST', `/agent/orders/${near}/accept`)).status, 204);
  const order = (await customer('GET', `/orders/${near}`)).data;
  const km = Number(order.distance_km);
  assert.equal(order.agent_vehicle, 'Bicycle');
  assert.equal(order.eta_minutes - before, Math.round(km * RIDE_MINUTES_PER_KM * BICYCLE_SLOWER) - Math.round(km * RIDE_MINUTES_PER_KM));
});
