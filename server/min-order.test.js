import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser } from './test-app.js';

const admin = browser(), owner = browser(), staff = browser(), customer = browser();
let forno, penne, addressId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  forno = (await customer('GET', '/restaurants?q=forno')).data[0].id;
  await admin('POST', `/admin/restaurants/${forno}/login`, { name: 'Rosa', email: 'rosa@example.com', phone: '9876543211', password: 'password1' });
  await owner('POST', '/auth/login', { email: 'rosa@example.com', password: 'password1' });
  await owner('POST', '/kitchen/staff', { name: 'Sam', email: 'sam@example.com', phone: '9876543212', password: 'password1' });
  await staff('POST', '/auth/login', { email: 'sam@example.com', password: 'password1' });
  await customer('POST', '/auth/signup', { name: 'Riya', email: 'riya@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  addressId = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Saheed Nagar', lat: 20.29, lng: 85.845 })).data.id;
  penne = (await customer('GET', `/restaurants/${forno}`)).data.menu.find((d) => d.name === 'Penne Arrabbiata');
});

const cart = (quantity, pickup = false) => ({ restaurantId: forno, items: [{ id: penne.id, quantity }], ...(pickup ? { pickup: true } : { addressId }) });
const order = async (body) => {
  const { data: bill } = await customer('POST', '/orders/quote', body);
  return customer('POST', '/orders', { ...body, total: bill.total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') });
};

test('a restaurant delivers only orders above its minimum', async () => {
  assert.equal((await owner('PUT', '/kitchen/min-order', { amount: 20 })).status, 400);
  assert.equal((await staff('PUT', '/kitchen/min-order', { amount: 400 })).status, 403, 'only the owner');
  assert.equal((await owner('PUT', '/kitchen/min-order', { amount: 400 })).status, 204);
  assert.equal((await customer('GET', `/restaurants/${forno}`)).data.min_order, 400);

  const { data: bill } = await customer('POST', '/orders/quote', cart(1));
  assert.equal(bill.min_order_short, 400 - penne.price);
  const refused = await order(cart(1));
  assert.deepEqual([refused.status, refused.data.error], [409, `Forno Rosso delivers orders from ₹400. Add ₹${400 - penne.price} more, or choose takeaway.`]);
  assert.equal((await order(cart(1, true))).status, 201, 'takeaway has no minimum');
  assert.equal((await order(cart(2))).status, 201);

  assert.equal((await owner('PUT', '/kitchen/min-order', { amount: null })).status, 204);
  assert.equal((await customer('POST', '/orders/quote', cart(1))).data.min_order_short, 0);
});
