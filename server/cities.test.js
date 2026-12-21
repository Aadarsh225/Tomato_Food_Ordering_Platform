import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { addCitySamples } from './seed.js';

const admin = browser(), customer = browser(), here = browser(), there = browser();
const person = (name, extra = {}) => ({ name, email: `${name}@example.com`, phone: '9876543210', password: 'password1', role: 'customer', ...extra });
const PURI = { lat: 19.81, lng: 85.83 };
let restaurants;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', person('asha'));
  restaurants = (await customer('GET', '/restaurants')).data;
});

test('restaurants, addresses and bills follow the city of their pin', async () => {
  const count = (city) => restaurants.filter((r) => r.city === city).length;
  assert.deepEqual([count('bhubaneswar'), count('cuttack'), count('puri')], [8, 1, 1]);

  assert.equal((await customer('POST', '/addresses', { label: 'Other', line: '3 Beach Road', area: 'Swargadwar', lat: 22.57, lng: 88.36 })).status, 400, 'outside every city');
  const { status, data: { id: addressId } } = await customer('POST', '/addresses', { label: 'Other', line: '3 Beach Road', area: 'Swargadwar', ...PURI });
  assert.equal(status, 201, 'a pin in Puri is fine');
  const sea = (await customer('GET', `/restaurants/${restaurants.find((r) => r.city === 'puri').id}`)).data;
  assert.equal((await customer('POST', '/orders/quote', { restaurantId: sea.id, addressId, items: [{ id: sea.menu[0].id, quantity: 1 }] })).status, 200);
  const forno = (await customer('GET', `/restaurants/${restaurants.find((r) => r.name === 'Forno Rosso').id}`)).data;
  const far = await customer('POST', '/orders/quote', { restaurantId: forno.id, addressId, items: [{ id: forno.menu.at(-1).id, quantity: 1 }] });
  assert.deepEqual([far.status, far.data.error], [409, 'Forno Rosso is in Bhubaneswar, and this address is in Puri. Choose a restaurant in Puri.']);
});

test('orders go only to delivery agents in the same city', async () => {
  assert.equal((await browser()('POST', '/auth/signup', person('nocity', { role: 'agent', vehicle: 'Scooter', city: 'kolkata' }))).status, 400);
  for (const [who, name, city] of [[here, 'imran', 'bhubaneswar'], [there, 'ravi', 'cuttack']]) {
    const { data } = await who('POST', '/auth/signup', person(name, { role: 'agent', vehicle: 'Scooter', city }));
    assert.equal(data.city, city);
    await admin('PATCH', `/admin/agents/${data.id}`, { status: 'active' });
    await who('PUT', '/agent/online', { online: true });
  }
  const forno = (await customer('GET', `/restaurants/${restaurants.find((r) => r.name === 'Forno Rosso').id}`)).data;
  const addressId = (await customer('POST', '/addresses', { label: 'Home', line: '1 Main Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
  const cart = { restaurantId: forno.id, addressId, items: [{ id: forno.menu.at(-1).id, quantity: 1 }] };
  const { total } = (await customer('POST', '/orders/quote', cart)).data;
  const { data: { id } } = await customer('POST', '/orders', { ...cart, total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') });
  for (const status of ['confirmed', 'preparing', 'ready']) await admin('POST', `/admin/orders/${id}/status`, { status });

  assert.deepEqual((await there('GET', '/agent')).data.offers.map((o) => o.id), [], 'not shown in Cuttack');
  assert.equal((await there('POST', `/agent/orders/${id}/accept`)).status, 409);
  assert.deepEqual((await here('GET', '/agent')).data.offers.map((o) => o.id), [id]);
  assert.equal((await here('POST', `/agent/orders/${id}/accept`)).status, 204);
  assert.equal((await admin('GET', '/admin/agents')).data.find((a) => a.name === 'ravi').city, 'cuttack');
});

test('the samples for other cities are added only once', async () => {
  await pool.query("DELETE FROM restaurants WHERE name = 'Sea Breeze Cafe'");
  await addCitySamples();
  assert.equal((await pool.query("SELECT 1 FROM restaurants WHERE name = 'Sea Breeze Cafe'")).rowCount, 0);
});
