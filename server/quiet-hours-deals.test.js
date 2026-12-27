import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser } from './test-app.js';

const admin = browser(), owner = browser(), customer = browser();
let restaurantId, items;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  const rosa = { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' };
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, rosa);
  await owner('POST', '/auth/login', rosa);
  await customer('POST', '/auth/signup', { name: 'Riya', email: 'c@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  const dish = (await customer('GET', `/restaurants/${restaurantId}`)).data.menu.find((d) => d.price >= 250);
  items = [{ id: dish.id, quantity: 2 }];
});

/** India time `hours` from now, as HH:MM. */
const india = (hours) => new Date(Date.now() + (5.5 + hours) * 3_600_000).toISOString().slice(11, 16);
const deal = { kind: 'percent', amount: 20, max: 100, min: 0 };
const quote = async () => (await customer('POST', '/orders/quote', { restaurantId, items })).data;

test("a deal with hours comes off only in the restaurant's quiet hours", async () => {
  assert.equal((await owner('PUT', '/kitchen/deal', { ...deal, from: '15:00' })).status, 400, 'both times or neither');
  assert.equal((await owner('PUT', '/kitchen/deal', { ...deal, from: '15:00', until: '15:00' })).status, 400);

  assert.equal((await owner('PUT', '/kitchen/deal', { ...deal, from: india(-1), until: india(1) })).status, 204);
  let bill = await quote();
  assert.equal(bill.deal.live, true);
  assert.ok(bill.deal_discount > 0, 'on now');
  assert.match(bill.deal.text, /^20% off up to ₹100, \d{1,2}:\d\d [ap]m to \d{1,2}:\d\d [ap]m$/);

  assert.equal((await owner('PUT', '/kitchen/deal', { ...deal, from: india(2), until: india(3) })).status, 204);
  bill = await quote();
  assert.deepEqual([bill.deal.live, bill.deal_discount], [false, 0], 'not on now');
  const kitchen = (await owner('GET', '/kitchen/menu')).data.deal;
  assert.deepEqual([kitchen.from, kitchen.until], [india(2), india(3)], 'the owner still sees the deal and its hours');

  assert.equal((await owner('PUT', '/kitchen/deal', deal)).status, 204);
  bill = await quote();
  assert.deepEqual([bill.deal.live, bill.deal.from, bill.deal.text], [true, null, '20% off up to ₹100'], 'all day');
});
