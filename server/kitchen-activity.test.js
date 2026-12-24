import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser } from './test-app.js';

const admin = browser(), owner = browser(), staff = browser(), otherOwner = browser(), customer = browser();
const rosa = { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' };
const cook = { name: 'Deepak Cook', email: 'deepak@example.com', phone: '9876543214', password: 'password1' };
let restaurantId, dish, cart;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  const [{ id: otherId }] = (await customer('GET', '/restaurants?q=smash')).data;
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, rosa);
  await owner('POST', '/auth/login', rosa);
  await owner('POST', '/kitchen/staff', cook);
  await staff('POST', '/auth/login', cook);
  await admin('POST', `/admin/restaurants/${otherId}/login`, { name: 'Other Owner', email: 'other@example.com', phone: '9876543215', password: 'password1' });
  await otherOwner('POST', '/auth/login', { email: 'other@example.com', password: 'password1' });
  dish = (await customer('GET', `/restaurants/${restaurantId}`)).data.menu.find((d) => d.name === 'Penne Arrabbiata');
  const address = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data;
  cart = { restaurantId, items: [{ id: dish.id, quantity: 1 }], addressId: address.id };
});

const order = async () => {
  const { total } = (await customer('POST', '/orders/quote', cart)).data;
  return (await customer('POST', '/orders', { ...cart, total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') })).data.id;
};
/** The log is written once each answer is sent, so wait for it to have `count` entries. */
async function activity(count) {
  for (let i = 0; i < 50; i++) {
    const { data } = await owner('GET', '/kitchen/activity');
    if (data.length >= count) return data.map((a) => `${a.by_name}: ${a.action}`).reverse();
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Expected ${count} entries`);
}

test('the owner sees who in the kitchen did what, and only what worked', async () => {
  const first = await order();
  const second = await order();
  assert.equal((await staff('POST', `/kitchen/orders/${first}/accept`, { minutes: 20 })).status, 204);
  assert.equal((await staff('POST', `/kitchen/orders/${first}/accept`, { minutes: 20 })).status, 409, 'a second try fails and is not recorded');
  assert.equal((await staff('POST', `/kitchen/orders/${first}/ready`)).status, 204);
  assert.equal((await owner('POST', `/kitchen/orders/${second}/reject`, { reason: 'The kitchen is too busy' })).status, 204);
  assert.equal((await staff('PATCH', `/kitchen/items/${dish.id}`, { is_available: false })).status, 204);
  assert.equal((await staff('PUT', '/kitchen/busy', { minutes: 15 })).status, 400, 'not recorded');
  assert.equal((await staff('PUT', '/kitchen/busy', { minutes: 20 })).status, 204);
  assert.equal((await staff('PUT', '/kitchen/pause', { paused: true })).status, 204);
  assert.equal((await owner('PUT', '/kitchen/hours', { opens_at: '09:00', closes_at: '23:00' })).status, 204, 'settings are not in this log');

  assert.deepEqual(await activity(6), [
    `Deepak Cook: Accepted order #${first}, ready in 20 minutes`,
    `Deepak Cook: Marked order #${first} ready`,
    `Rosa Kitchen: Rejected order #${second}: The kitchen is too busy`,
    'Deepak Cook: Marked Penne Arrabbiata sold out',
    'Deepak Cook: Set busy: 20 extra minutes for an hour',
    'Deepak Cook: Paused new orders for 30 minutes',
  ]);
  const [latest] = (await owner('GET', '/kitchen/activity')).data;
  assert.equal(latest.by_owner, false);
  assert.ok(latest.created_at);
});

test('staff and other restaurants cannot read it', async () => {
  assert.equal((await staff('GET', '/kitchen/activity')).status, 403);
  assert.deepEqual((await otherOwner('GET', '/kitchen/activity')).data, []);
  assert.equal((await customer('GET', '/kitchen/activity')).status, 403);
});
