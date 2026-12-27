import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser } from './test-app.js';

const admin = browser(), customer = browser(), kitchen = browser();
const owner = { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' };
let restaurantId;
// HH:MM in India, some hours from now.
const inIndia = (hours) => new Date(Date.now() + hours * 3_600_000).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const dish = { category: 'Breakfast', name: 'Masala Omelette', description: '', price: 120, is_veg: false, is_bestseller: false, is_available: true };

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, owner);
  await kitchen('POST', '/auth/login', owner);
});

test('a dish served only at some hours can be ordered only then', async () => {
  assert.equal((await kitchen('POST', '/kitchen/items', { ...dish, served_from: '7:00', served_until: '11:00' })).status, 400);
  // Served from two hours from now, so not now.
  // Read once, so the check below cannot fall on the next minute.
  const [from, until] = [inIndia(2), inIndia(4)];
  const { status, data: { id } } = await kitchen('POST', '/kitchen/items', { ...dish, served_from: from, served_until: until });
  assert.equal(status, 201);
  const shown = (await customer('GET', `/restaurants/${restaurantId}`)).data.menu.find((d) => d.id === id);
  assert.deepEqual([shown.served_from, shown.served_until, shown.served_now], [from, until, false]);
  const cart = { restaurantId, items: [{ id, quantity: 1 }], pickup: true };
  assert.deepEqual((await customer('POST', '/orders/quote', cart)).data.unavailable, [0]);

  // A window that started an hour ago, and one past midnight, both include now.
  for (const [from, until] of [[inIndia(-1), inIndia(1)], [inIndia(3), inIndia(1)]]) {
    assert.equal((await kitchen('PUT', `/kitchen/items/${id}`, { ...dish, served_from: from, served_until: until })).status, 204);
    assert.deepEqual((await customer('POST', '/orders/quote', cart)).data.unavailable, [], `${from} to ${until}`);
  }
  // Leaving both times out means all day.
  await kitchen('PUT', `/kitchen/items/${id}`, dish);
  const allDay = (await customer('GET', `/restaurants/${restaurantId}`)).data.menu.find((d) => d.id === id);
  assert.deepEqual([allDay.served_from, allDay.served_until, allDay.served_now], ['00:00', '00:00', true]);
});
