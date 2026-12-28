import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser } from './test-app.js';

const admin = browser(), customer = browser(), kitchen = browser();
const owner = { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' };
let restaurantId, penne;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, owner);
  await kitchen('POST', '/auth/login', owner);
});

const menu = async () => (await customer('GET', `/restaurants/${restaurantId}`)).data.menu;
const save = (dish, spice_levels) => kitchen('PUT', `/kitchen/items/${dish.id}`, { ...dish, spice_levels });
const quote = (items) => customer('POST', '/orders/quote', { restaurantId, items, pickup: true });
const order = async (items) => {
  const cart = { restaurantId, items, pickup: true };
  const { data: bill } = await quote(items);
  return customer('POST', '/orders', { ...cart, total: bill.total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') });
};

test('the customer chooses how spicy on a dish that allows it', async () => {
  penne = (await menu()).find((d) => d.name === 'Penne Arrabbiata');
  assert.equal(penne.spice_levels, false);
  assert.deepEqual((await quote([{ id: penne.id, quantity: 1, spice: 'Hot' }])).data.unavailable, [0], 'not offered yet');

  assert.equal((await save(penne, true)).status, 204);
  penne = (await menu()).find((d) => d.id === penne.id);
  assert.equal(penne.spice_levels, true);
  assert.equal((await quote([{ id: penne.id, quantity: 1, spice: 'Extra hot' }])).status, 400);

  const placed = await order([{ id: penne.id, quantity: 1, spice: 'Hot' }, { id: penne.id, quantity: 2, spice: 'Mild' }, { id: penne.id, quantity: 1 }]);
  assert.equal(placed.status, 201, JSON.stringify(placed.data));
  const names = ['Penne Arrabbiata (Hot)', 'Penne Arrabbiata (Mild)', 'Penne Arrabbiata'];
  assert.deepEqual((await customer('GET', `/orders/${placed.data.id}`)).data.items.map((i) => i.name), names);
  assert.deepEqual((await kitchen('GET', '/kitchen')).data.orders.find((o) => o.id === placed.data.id).items.map((i) => i.name), names);
  assert.deepEqual((await customer('GET', `/orders/${placed.data.id}/again`)).data.items.map((i) => i.spice), ['Hot', 'Mild', null]);

  assert.equal((await save(penne, false)).status, 204);
  const again = (await customer('GET', `/orders/${placed.data.id}/again`)).data;
  assert.deepEqual([again.items.map((i) => i.spice), again.missing], [[null, null, null], []], 'the dish stays, without the spice level');
});

test('the same dish at two spice levels is two lines, but not twice at one', async () => {
  await save(penne, true);
  assert.equal((await quote([{ id: penne.id, quantity: 1, spice: 'Hot' }, { id: penne.id, quantity: 1, spice: 'Hot' }])).status, 400);
});
