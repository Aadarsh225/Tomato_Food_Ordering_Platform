import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), customer = browser();
let restaurantId, cart;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { name: 'Riya', email: 'riya@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  const addressId = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
  restaurantId = (await customer('GET', '/restaurants?q=forno')).data[0].id;
  await pool.query("UPDATE restaurants SET opens_at = '00:00', closes_at = '23:59' WHERE id = $1", [restaurantId]);
  const dish = (await customer('GET', `/restaurants/${restaurantId}`)).data.menu.find((d) => !d.sizes.length);
  cart = { restaurantId, addressId, items: [{ id: dish.id, quantity: 1 }], paymentMethod: 'online' };
});

const place = async (extra = {}) => {
  const quote = (await customer('POST', '/orders/quote', { ...cart, ...extra })).data;
  return customer('POST', '/orders', { ...cart, ...extra, total: quote.total, requestId: randomBytes(16).toString('hex') });
};

test('a paused city takes no deliveries until the pause ends, but pickup and later bookings still work', async () => {
  assert.equal((await admin('PUT', '/admin/city-pauses/bhubaneswar', { reason: 'Heavy rain', hours: 2 })).status, 204);
  const [pause] = (await customer('GET', '/city-pauses')).data;
  assert.deepEqual([pause.city, pause.reason], ['bhubaneswar', 'Heavy rain']);
  assert.ok(Math.abs(Date.parse(pause.until) - Date.now() - 2 * 3_600_000) < 60_000);

  const refused = await place();
  assert.equal(refused.status, 409);
  assert.match(refused.data.error, /^Deliveries in Bhubaneswar are paused until .+: Heavy rain\. You can pick up your order, or book a delivery for after that\.$/);
  assert.equal((await place({ pickup: true })).status, 201, 'pickup needs no agent');

  const { slots } = (await customer('POST', '/orders/quote', cart)).data.restaurant;
  const during = slots.find((s) => Date.parse(s) < Date.parse(pause.until));
  if (during) assert.equal((await place({ scheduledFor: during })).status, 409, 'booked inside the pause');
  const after = slots.find((s) => Date.parse(s) >= Date.parse(pause.until));
  assert.ok(after, 'there is a time after the pause');
  assert.equal((await place({ scheduledFor: after })).status, 201);

  assert.equal((await customer('GET', '/city-pauses')).data.length, 1, 'other cities carry on');

  assert.equal((await admin('DELETE', '/admin/city-pauses/bhubaneswar')).status, 204);
  assert.deepEqual((await customer('GET', '/city-pauses')).data, []);
  assert.equal((await place()).status, 201);
});

test('a pause ends on its own, and only admins can set one', async () => {
  await admin('PUT', '/admin/city-pauses/bhubaneswar', { reason: 'Heavy rain', hours: 1 });
  await pool.query("UPDATE city_pauses SET until = now() - interval '1 second'");
  assert.deepEqual((await customer('GET', '/city-pauses')).data, []);
  assert.equal((await place()).status, 201);

  const pause = (body, city = 'cuttack', who = admin) => who('PUT', `/admin/city-pauses/${city}`, body);
  assert.equal((await pause({ reason: 'Rain', hours: 1 }, 'mumbai')).status, 404);
  assert.equal((await pause({ reason: ' ', hours: 1 })).data.error, 'Give a reason of up to 100 characters, such as heavy rain.');
  assert.equal((await pause({ reason: 'Rain', hours: 5 })).data.error, 'Pause for 1, 2, 3, 6 hours.');
  assert.equal((await pause({ reason: 'Rain', hours: 1 }, 'cuttack', customer)).status, 403);
  assert.equal((await customer('DELETE', '/admin/city-pauses/bhubaneswar')).status, 403);
});
