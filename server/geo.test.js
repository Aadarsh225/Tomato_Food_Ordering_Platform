import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { pinSamples } from './seed.js';

const customer = browser();
const stranger = browser();
const home = { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.355, lng: 85.82 };

before(async () => {
  for (const [call, email] of [[customer, 'pin@example.com'], [stranger, 'other@example.com']]) {
    await call('POST', '/auth/signup', { name: 'Test Person', email, phone: '9876543210', password: 'password1', role: 'customer' });
  }
});

test('every sample restaurant is on the map', async () => {
  const { data } = await customer('GET', '/restaurants');
  assert.equal(data.length, 8);
  for (const r of data) assert.ok(r.lat > 20 && r.lng > 85, r.name);
});

test('pinning the samples fills in missing pins but never moves one an admin chose', async () => {
  await pool.query("UPDATE restaurants SET lat = NULL, lng = NULL WHERE name = 'Forno Rosso'");
  await pool.query("UPDATE restaurants SET lat = 20.3, lng = 85.8 WHERE name = 'Smash Street'");
  await pinSamples();
  const { rows } = await pool.query("SELECT lat, lng FROM restaurants WHERE name IN ('Forno Rosso', 'Smash Street') ORDER BY name");
  assert.deepEqual(rows, [{ lat: 20.2903, lng: 85.8462 }, { lat: 20.3, lng: 85.8 }]);
});

test('an address needs a pin inside the city', async () => {
  for (const pin of [{ lat: undefined }, { lat: '20.355' }, { lng: null }, { lat: 12.97, lng: 77.59 }]) {
    assert.equal((await customer('POST', '/addresses', { ...home, ...pin })).status, 400, JSON.stringify(pin));
  }
  const { status, data } = await customer('POST', '/addresses', home);
  assert.deepEqual([status, data.lat, data.lng], [201, 20.355, 85.82]);
});

test('customers can move only their own pins, and past orders keep the old one', async () => {
  const { data: address } = await customer('POST', '/addresses', home);
  const [restaurant] = (await customer('GET', '/restaurants?q=forno')).data;
  const { menu } = (await customer('GET', `/restaurants/${restaurant.id}`)).data;
  const cart = { restaurantId: restaurant.id, items: [{ id: menu[0].id, quantity: 1 }], addressId: address.id };
  const { total } = (await customer('POST', '/orders/quote', cart)).data;
  const order = await customer('POST', '/orders', { ...cart, total, paymentMethod: 'cod', requestId: 'b'.repeat(32) });
  assert.equal(order.status, 201);

  const moved = { lat: 20.29, lng: 85.84 };
  assert.equal((await stranger('PUT', `/addresses/${address.id}/pin`, moved)).status, 404);
  assert.equal((await customer('PUT', `/addresses/${address.id}/pin`, { lat: 0, lng: 0 })).status, 400);
  assert.equal((await customer('PUT', `/addresses/${address.id}/pin`, moved)).status, 204);
  const saved = (await customer('GET', '/addresses')).data.find((a) => a.id === address.id);
  assert.deepEqual([saved.lat, saved.lng], [20.29, 85.84]);
  const { rows } = await pool.query('SELECT lat, lng FROM orders WHERE id = $1', [order.data.id]);
  assert.deepEqual(rows[0], { lat: 20.355, lng: 85.82 });
});
