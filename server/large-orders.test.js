import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser } from './test-app.js';
import { LARGE_NOTICE, readSlot } from './schedule.js';

const customer = browser();
let restaurantId, addressId, pizza, drink;

before(async () => {
  await customer('POST', '/auth/signup', { name: 'Riya', email: 'c@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  addressId = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
  restaurantId = (await customer('GET', '/restaurants?q=forno')).data[0].id;
  const { menu } = (await customer('GET', `/restaurants/${restaurantId}`)).data;
  pizza = menu.find((d) => d.price >= 280 && !d.sizes.length) ?? menu.find((d) => d.price >= 280);
  drink = menu.find((d) => d.price < 150);
});

const quote = async (items) => (await customer('POST', '/orders/quote', { restaurantId, items, addressId })).data;
const place = async (items, scheduledFor) => {
  const { total } = await quote(items);
  return customer('POST', '/orders', { restaurantId, items, addressId, total, paymentMethod: 'online', requestId: randomBytes(16).toString('hex'), scheduledFor });
};

test('a large order cannot be booked for an hour from now, which a small one can', () => {
  const noon = Date.parse('2026-12-28T06:30:00Z'); // noon in India
  const restaurant = { eta_minutes: 30, opens_at: '00:00', closes_at: '00:00', closed_dates: [] };
  const inAnHourAndAHalf = new Date(noon + 90 * 60_000).toISOString();
  assert.deepEqual(readSlot(inAnHourAndAHalf, restaurant, noon).scheduledFor, inAnHourAndAHalf);
  assert.throws(() => readSlot(inAnHourAndAHalf, restaurant, noon, LARGE_NOTICE), /no longer available/);
  const inThreeHours = new Date(noon + 180 * 60_000).toISOString();
  assert.equal(readSlot(inThreeHours, restaurant, noon, LARGE_NOTICE).scheduledFor, inThreeHours);
});

test('an order of ₹3,000 or more, or 15 dishes or more, must be booked 2 hours ahead', async () => {
  const small = await quote([{ id: drink.id, quantity: 14 }]);
  assert.equal(small.large_order, null, `${small.subtotal} for 14 dishes is not large`);
  const many = await quote([{ id: drink.id, quantity: 15 }]);
  assert.match(many.large_order, /2 hours' notice/);

  const items = [{ id: pizza.id, quantity: Math.ceil(3000 / pizza.price) }];
  const big = await quote(items);
  assert.ok(big.subtotal >= 3000 && big.large_order);
  const soonest = Date.parse(big.restaurant.slots[0]);
  assert.ok(soonest >= Date.now() + (120 + big.restaurant.eta_minutes) * 60_000 - 60_000, 'every time is at least 2 hours plus the usual time away');

  const now = await place(items);
  assert.equal(now.status, 409);
  assert.match(now.data.error, /2 hours' notice/);
  const tooSoon = small.restaurant.slots.find((slot) => Date.parse(slot) < soonest);
  if (tooSoon) assert.equal((await place(items, tooSoon)).status, 409, 'too soon for a large order');
  const booked = await place(items, big.restaurant.slots[0]);
  assert.equal(booked.status, 201, JSON.stringify(booked.data));
});
