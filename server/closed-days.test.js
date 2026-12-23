import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser } from './test-app.js';
import { openSlots, tableSlots } from './schedule.js';

const admin = browser(), customer = browser(), kitchen = browser();
const owner = { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' };
const india = (days) => new Date(Date.now() + 5.5 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
let restaurantId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, owner);
  await kitchen('POST', '/auth/login', owner);
});

test('booking slots skip closed days', () => {
  const now = Date.parse('2026-12-24T04:00:00Z');
  const restaurant = { eta_minutes: 30, opens_at: '00:00', closes_at: '00:00' };
  const days = (slots) => [...new Set(slots.map((s) => new Date(Date.parse(s) + 5.5 * 3_600_000).toISOString().slice(0, 10)))];
  assert.deepEqual(days(openSlots(restaurant, now)), ['2026-12-24', '2026-12-25', '2026-12-26']);
  assert.deepEqual(days(openSlots({ ...restaurant, closed_dates: ['2026-12-25'] }, now)), ['2026-12-24', '2026-12-26']);
  assert.ok(!days(tableSlots({ ...restaurant, closed_dates: ['2026-12-25'] }, now)).includes('2026-12-25'));
});

test('a restaurant closed today takes no orders, says why, and lists only coming closed days', async () => {
  for (const dates of [['2020-01-01'], [india(400)], ['25-12-2026'], 'x', Array.from({ length: 31 }, (_, i) => india(i + 1))]) {
    assert.equal((await kitchen('PUT', '/kitchen/closed-dates', { dates })).status, 400, JSON.stringify(dates).slice(0, 40));
  }
  assert.equal((await kitchen('PUT', '/kitchen/closed-dates', { dates: [india(2), india(0), india(2)] })).status, 204);
  const r = (await customer('GET', `/restaurants/${restaurantId}`)).data;
  assert.deepEqual([r.is_open, r.closed_dates], [false, [india(0), india(2)]]);
  const dish = r.menu.find((d) => d.name === 'Penne Arrabbiata');
  const bill = (await customer('POST', '/orders/quote', { restaurantId, items: [{ id: dish.id, quantity: 1 }], pickup: true })).data;
  assert.equal(bill.restaurant.is_open, false);
  const slots = (await customer('GET', `/orders/slots?restaurantId=${restaurantId}`)).data;
  assert.ok(slots.length > 0 && !slots.some((s) => [india(0), india(2)].includes(new Date(Date.parse(s) + 5.5 * 3_600_000).toISOString().slice(0, 10))));

  await kitchen('PUT', '/kitchen/closed-dates', { dates: [] });
  assert.equal((await customer('GET', `/restaurants/${restaurantId}`)).data.is_open, true);
});
