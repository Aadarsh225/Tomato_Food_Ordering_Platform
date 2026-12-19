import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), owner = browser(), near = browser(), far = browser(), kitchen = browser();
const addresses = {};
let forno, items;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  const person = { phone: '9876543210', password: 'password1' };
  forno = (await admin('GET', '/restaurants?q=forno')).data[0];
  // Near is about 1 km from the restaurant, far about 10 km.
  for (const [who, name, north] of [[owner, 'Riya', 0.005], [near, 'Neha', 0.009], [far, 'Farid', 0.09]]) {
    await who('POST', '/auth/signup', { ...person, name, email: `${name}@example.com`, role: 'customer' });
    addresses[name] = (await who('POST', '/addresses', { label: 'Home', line: `${name} House`, area: 'Saheed Nagar', lat: forno.lat + north, lng: forno.lng })).data.id;
  }
  await admin('POST', `/admin/restaurants/${forno.id}/login`, { ...person, name: 'Rosa', email: 'rosa@example.com' });
  await kitchen('POST', '/auth/login', { email: 'rosa@example.com', password: 'password1' });
  items = [{ id: (await admin('GET', `/restaurants/${forno.id}`)).data.menu[0].id, quantity: 2 }];
});

async function cancelledAt(status) {
  const cart = { restaurantId: forno.id, items, addressId: addresses.Riya };
  const { data: { total } } = await owner('POST', '/orders/quote', cart);
  const { data: { id } } = await owner('POST', '/orders', { ...cart, total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') });
  for (const step of ['confirmed', 'preparing', 'ready'].slice(0, ['placed', 'confirmed', 'preparing', 'ready'].indexOf(status))) {
    assert.equal((await admin('POST', `/admin/orders/${id}/status`, { status: step })).status, 204);
  }
  assert.equal((await admin('POST', `/admin/orders/${id}/cancel`, { reason: 'The customer could not be reached' })).status, 204);
  return id;
}

test('food cancelled while cooking is offered at half price to customers nearby only', async () => {
  const confirmedOnly = await cancelledAt('confirmed');
  const id = await cancelledAt('ready');
  const list = (await near('GET', '/rescue')).data;
  assert.deepEqual(list.map((o) => o.id), [id], 'not the one cancelled before cooking');
  assert.equal(list[0].rescue_price, Math.ceil(list[0].subtotal / 2));
  assert.deepEqual(list[0].addresses.map((a) => a.id), [addresses.Neha]);
  assert.deepEqual((await far('GET', '/rescue')).data, []);
  assert.deepEqual((await owner('GET', '/rescue')).data, [], 'not to the customer who cancelled');
  assert.equal((await kitchen('GET', '/rescue')).status, 403);

  assert.equal((await far('POST', `/rescue/${id}/claim`, { addressId: addresses.Farid })).status, 400, 'too far');
  assert.equal((await near('POST', `/rescue/${id}/claim`, { addressId: addresses.Farid })).status, 400, 'not their address');
  assert.equal((await near('POST', `/rescue/${confirmedOnly}/claim`, { addressId: addresses.Neha })).status, 409);

  const claimed = await near('POST', `/rescue/${id}/claim`, { addressId: addresses.Neha });
  assert.equal(claimed.status, 201);
  assert.equal((await far('POST', `/rescue/${id}/claim`, { addressId: addresses.Farid })).status, 409, 'rescued once');
  assert.deepEqual((await near('GET', '/rescue')).data, []);

  const order = (await near('GET', `/orders/${claimed.data.id}`)).data;
  assert.deepEqual([order.status, order.total, order.delivery_fee, order.tax, order.address, order.payment_method], ['ready', list[0].rescue_price, 0, 0, 'Neha House', 'cod']);
  assert.equal(order.subtotal - order.discount, order.total);
  assert.deepEqual(order.items.map((i) => i.quantity), [2]);
  assert.ok((await kitchen('GET', '/kitchen')).data.orders.some((o) => o.id === claimed.data.id), 'the kitchen sees it');
});

test('a rescue closes when its time runs out', async () => {
  const id = await cancelledAt('preparing');
  assert.equal((await near('GET', '/rescue')).data.length, 1);
  await pool.query("UPDATE orders SET rescue_until = now() - interval '1 second' WHERE id = $1", [id]);
  assert.deepEqual((await near('GET', '/rescue')).data, []);
  assert.equal((await near('POST', `/rescue/${id}/claim`, { addressId: addresses.Neha })).status, 409);
});
