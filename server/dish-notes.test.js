import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser } from './test-app.js';

const admin = browser(), customer = browser(), kitchen = browser();
const owner = { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' };
let restaurantId, penne, pizza;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, owner);
  await kitchen('POST', '/auth/login', owner);
  const { menu } = (await customer('GET', `/restaurants/${restaurantId}`)).data;
  penne = menu.find((d) => d.name === 'Penne Arrabbiata');
  pizza = menu.find((d) => d.sizes.length);
});

const order = async (items) => {
  const cart = { restaurantId, items, pickup: true };
  const quote = await customer('POST', '/orders/quote', cart);
  if (quote.status !== 200) return quote;
  return customer('POST', '/orders', { ...cart, total: quote.data.total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') });
};

test('a note on a dish reaches the kitchen, the order and a reorder', async () => {
  const placed = await order([
    { id: penne.id, quantity: 2, note: '  less   spicy,\n no onion ' },
    { id: pizza.id, quantity: 1, size: pizza.sizes[0].name, note: '   ' },
  ]);
  assert.equal(placed.status, 201);
  const notes = (o) => o.items.map((i) => i.note);
  assert.deepEqual(notes((await customer('GET', `/orders/${placed.data.id}`)).data), ['less spicy, no onion', null], 'spaces are tidied and an empty note is none');
  assert.deepEqual(notes((await kitchen('GET', '/kitchen')).data.orders.find((o) => o.id === placed.data.id)), ['less spicy, no onion', null]);
  assert.deepEqual((await customer('GET', `/orders/${placed.data.id}/again`)).data.items.map((i) => i.note), ['less spicy, no onion', null]);
});

test('a note must be short text', async () => {
  const long = await order([{ id: penne.id, quantity: 1, note: 'x'.repeat(81) }]);
  assert.equal(long.status, 400);
  assert.match(long.data.error, /up to 80/);
  assert.equal((await order([{ id: penne.id, quantity: 1, note: { evil: true } }])).status, 400);
  assert.equal((await order([{ id: penne.id, quantity: 1, note: 'x'.repeat(80) }])).status, 201);
});
