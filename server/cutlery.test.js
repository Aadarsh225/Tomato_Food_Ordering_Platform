import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser } from './test-app.js';

const admin = browser(), customer = browser(), kitchen = browser();
const owner = { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' };
let cart;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  const [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, owner);
  await kitchen('POST', '/auth/login', owner);
  const dish = (await customer('GET', `/restaurants/${restaurantId}`)).data.menu.find((d) => d.name === 'Penne Arrabbiata');
  cart = { restaurantId, items: [{ id: dish.id, quantity: 1 }], pickup: true };
});

const place = async (noCutlery) => {
  const { total } = (await customer('POST', '/orders/quote', cart)).data;
  return (await customer('POST', '/orders', { ...cart, total, noCutlery, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') })).data.id;
};

test('a customer can ask for no cutlery; the kitchen sees it and counts it in its insights', async () => {
  const without = await place(true);
  const usual = await place('yes');
  assert.deepEqual([(await customer('GET', `/orders/${without}`)).data.no_cutlery, (await customer('GET', `/orders/${usual}`)).data.no_cutlery], [true, false], 'only true counts');
  const tickets = (await kitchen('GET', '/kitchen')).data.orders;
  assert.deepEqual([without, usual].map((id) => tickets.find((o) => o.id === id).no_cutlery), [true, false]);

  for (const id of [without, usual]) {
    const { delivery_code: code } = (await customer('GET', `/orders/${id}`)).data;
    await kitchen('POST', `/kitchen/orders/${id}/accept`, { minutes: 10 });
    await kitchen('POST', `/kitchen/orders/${id}/ready`);
    assert.equal((await kitchen('POST', `/kitchen/orders/${id}/collected`, { code })).status, 204);
  }
  const { customers } = (await kitchen('GET', '/kitchen/insights?days=7')).data;
  assert.deepEqual([customers.no_cutlery, customers.orders], [1, 2]);
});
