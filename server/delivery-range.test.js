import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser } from './test-app.js';
import { distanceKm } from './geo.js';

const admin = browser(), customer = browser();
let restaurant, near, far, cart;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  const [{ id }] = (await customer('GET', '/restaurants?q=forno')).data;
  restaurant = (await customer('GET', `/restaurants/${id}`)).data;
  const add = async (pin) => (await customer('POST', '/addresses', { label: 'Home', line: '1 Main Road', area: 'Patia', ...pin })).data.id;
  near = await add({ lat: restaurant.lat + 0.01, lng: restaurant.lng });
  // The far corner of the city, more than 12 km away.
  const corner = { lat: 20.18, lng: 85.70 };
  assert.ok(distanceKm(corner, restaurant) > 12);
  far = await add(corner);
  const dish = restaurant.menu.find((d) => !d.sizes?.length);
  cart = { restaurantId: id, items: [{ id: dish.id, quantity: 1 }], paymentMethod: 'cod' };
});

const quote = (addressId) => customer('POST', '/orders/quote', { ...cart, addressId });

test('a restaurant delivers only within its range, which the admin can change', async () => {
  assert.equal((await customer('GET', '/restaurants')).data.find((r) => r.id === restaurant.id).delivery_km, 12);
  const ok = await quote(near);
  assert.equal(ok.status, 200);

  const tooFar = await quote(far);
  assert.equal(tooFar.status, 409);
  assert.match(tooFar.data.error, /^Forno Rosso delivers up to 12 km, and this address is \d+\.\d km away/);
  const order = await customer('POST', '/orders', { ...cart, addressId: far, total: ok.data.total, requestId: randomBytes(16).toString('hex') });
  assert.equal(order.status, 409, 'checkout refuses it too');

  const body = { ...restaurant, is_open: restaurant.taking_orders };
  for (const bad of [0, 31, '20', 2.5]) assert.equal((await admin('PUT', `/admin/restaurants/${restaurant.id}`, { ...body, delivery_km: bad })).status, 400, String(bad));
  assert.equal((await admin('PUT', `/admin/restaurants/${restaurant.id}`, { ...body, delivery_km: 30 })).status, 204);
  assert.equal((await quote(far)).status, 200);
});
