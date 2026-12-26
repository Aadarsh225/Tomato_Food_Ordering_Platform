import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), customer = browser(), agent = browser();
const address = {};
let restaurantId, items;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  const person = { phone: '9876543210', password: 'password1' };
  await customer('POST', '/auth/signup', { ...person, name: 'Riya', email: 'c@example.com', role: 'customer' });
  const { id } = (await agent('POST', '/auth/signup', { ...person, name: 'Sonu', email: 'a@example.com', role: 'agent', vehicle: 'Scooter' })).data;
  await admin('PATCH', `/admin/agents/${id}`, { status: 'active' });
  await agent('PUT', '/agent/online', { online: true });
  await agent('PUT', '/agent/position', { lat: 20.291, lng: 85.846 });
  const home = { label: 'Home', line: '12 Temple Road', area: 'Patia' };
  // Forno Rosso is at 20.2903, 85.8462. The second address is further on the way to the first; the third is the other way.
  for (const [name, lat, lng] of [['first', 20.3, 85.84], ['on the way', 20.31, 85.835], ['other way', 20.27, 85.86]]) {
    address[name] = (await customer('POST', '/addresses', { ...home, lat, lng })).data.id;
  }
  restaurantId = (await customer('GET', '/restaurants?q=forno')).data[0].id;
  items = [{ id: (await customer('GET', `/restaurants/${restaurantId}`)).data.menu[0].id, quantity: 1 }];
});

async function ready(addressId) {
  const { total } = (await customer('POST', '/orders/quote', { restaurantId, items, addressId })).data;
  const { data } = await customer('POST', '/orders', { restaurantId, items, addressId, total, paymentMethod: 'online', requestId: randomBytes(16).toString('hex') });
  await customer('POST', `/orders/${data.id}/payment/confirm`);
  for (const status of ['confirmed', 'preparing', 'ready']) assert.equal((await admin('POST', `/admin/orders/${data.id}/status`, { status })).status, 204);
  return data.id;
}
const home = async () => (await agent('GET', '/agent')).data;
const order = async (id) => (await customer('GET', `/orders/${id}`)).data;

test('an agent who just left the restaurant takes a second order going the same way', async () => {
  const first = await ready(address.first);
  assert.equal((await agent('POST', `/agent/orders/${first}/accept`)).status, 204);
  const onTheWay = await ready(address['on the way']);
  const otherWay = await ready(address['other way']);
  assert.equal((await home()).trip_offer, null, 'not before the first order is picked up');

  assert.equal((await agent('POST', `/agent/orders/${first}/pickup`)).status, 204);
  const offer = (await home()).trip_offer;
  assert.equal(offer.id, onTheWay);
  assert.ok(offer.earning > 0 && offer.detour_km < 1, JSON.stringify(offer));
  assert.equal((await agent('POST', `/agent/orders/${otherWay}/add-to-trip`)).status, 409, 'too far out of the way');

  await pool.query("UPDATE order_events SET created_at = created_at - interval '11 minutes' WHERE order_id = $1 AND status = 'picked_up'", [first]);
  assert.equal((await home()).trip_offer, null, 'too long after leaving the restaurant');
  assert.equal((await agent('POST', `/agent/orders/${onTheWay}/add-to-trip`)).status, 409);
  await pool.query("UPDATE order_events SET created_at = now() WHERE order_id = $1 AND status = 'picked_up'", [first]);

  assert.equal((await agent('POST', `/agent/orders/${onTheWay}/add-to-trip`)).status, 204);
  const now = await home();
  assert.deepEqual([now.delivery.id, now.next_stop.id, now.trip_offer], [first, onTheWay, null]);
  assert.equal((await order(onTheWay)).status, 'picked_up');
  assert.equal((await order(onTheWay)).stop_before, true);
  assert.equal((await order(first)).stop_before, false);
  const extra = (await order(onTheWay)).trip_extra_km;
  assert.ok(extra >= 0 && Math.abs(extra - offer.detour_km) < 0.06, `the detour is kept for the expected time: ${extra}`);
  assert.equal((await order(first)).trip_extra_km, null);
  assert.equal((await agent('POST', `/agent/orders/${otherWay}/add-to-trip`)).status, 409, 'two orders at most');

  assert.equal((await agent('PUT', `/agent/orders/${first}/location`, { lat: 20.295, lng: 85.843 })).status, 204);
  assert.deepEqual((await pool.query('SELECT agent_lat FROM orders WHERE id = $1', [onTheWay])).rows[0], { agent_lat: 20.295 }, 'both customers see the agent move');

  const [{ delivery_code: code }] = (await pool.query('SELECT delivery_code FROM orders WHERE id = $1', [first])).rows;
  assert.equal((await agent('POST', `/agent/orders/${first}/deliver`, { code })).status, 204);
  const after = await home();
  assert.deepEqual([after.delivery.id, after.next_stop], [onTheWay, null]);
  assert.equal((await order(onTheWay)).stop_before, false, 'now it is the next stop');
});
