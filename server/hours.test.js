import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { isLateNight, isWithinHours, openSlots } from './schedule.js';

const admin = browser(), customer = browser(), kitchen = browser();
let restaurantId, pizza, lemonade, addressId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { name: 'Test Person', phone: '9876543210', password: 'password1', email: 'c@example.com', role: 'customer' });
  addressId = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
  restaurantId = (await customer('GET', '/restaurants?q=forno')).data[0].id;
  const { menu } = (await customer('GET', `/restaurants/${restaurantId}`)).data;
  pizza = menu.find((d) => d.name === 'Margherita');
  lemonade = menu.find((d) => d.name === 'Mint Lemonade');
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, { name: 'Rosa', email: 'rosa@example.com', phone: '9876543211', password: 'password1' });
  await kitchen('POST', '/auth/login', { email: 'rosa@example.com', password: 'password1' });
});

const quote = async (items, extra) => (await customer('POST', '/orders/quote', { restaurantId, items, addressId, ...extra })).data;
async function order(items, extra) {
  const { total } = await quote(items, extra);
  return customer('POST', '/orders', { restaurantId, items, addressId, total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex'), ...extra });
}
const minuteInIndia = () => { const t = new Date(Date.now() + 5.5 * 3600_000); return t.getUTCHours() * 60 + t.getUTCMinutes(); };
const clockTime = (minutes) => { const m = ((minutes % 1440) + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
const setHours = (opens, closes) => pool.query('UPDATE restaurants SET opens_at = $1, closes_at = $2 WHERE id = $3', [opens, closes, restaurantId]);

test('hours can run past midnight, and the same time means all day', () => {
  assert.ok(isWithinHours(11 * 60, '11:00', '23:00'));
  assert.ok(!isWithinHours(23 * 60, '11:00', '23:00'));
  assert.ok(isWithinHours(23 * 60, '18:00', '02:00'));
  assert.ok(isWithinHours(60, '18:00', '02:00'));
  assert.ok(!isWithinHours(3 * 60, '18:00', '02:00'));
  assert.ok(isWithinHours(5, '00:00', '00:00'));
  assert.ok(isLateNight(Date.parse('2026-12-17T23:00:00+05:30')));
  assert.ok(isLateNight(Date.parse('2026-12-18T04:59:00+05:30')));
  assert.ok(!isLateNight(Date.parse('2026-12-18T05:00:00+05:30')));
  assert.ok(!isLateNight(Date.parse('2026-12-17T22:59:00+05:30')));
});

test('a booked delivery must let the kitchen start within its hours', () => {
  const slots = openSlots({ eta_minutes: 30, opens_at: '18:00', closes_at: '21:00' }, Date.parse('2026-12-17T09:00:00+05:30'));
  assert.equal(slots[0], new Date('2026-12-17T18:30:00+05:30').toISOString());
  assert.ok(slots.includes(new Date('2026-12-17T21:00:00+05:30').toISOString()));
  assert.ok(!slots.includes(new Date('2026-12-17T21:30:00+05:30').toISOString()));
});

test('outside its hours a restaurant takes only orders booked for later', async () => {
  // Closed from half an hour ago until two hours from now, and open the rest of the day.
  const now = minuteInIndia();
  await setHours(clockTime(now + 120), clockTime(now - 30));
  try {
    const r = (await customer('GET', `/restaurants/${restaurantId}`)).data;
    assert.deepEqual([r.is_open, r.taking_orders, r.opens_at], [false, true, clockTime(now + 120)]);
    assert.equal((await customer('GET', '/restaurants')).data.find((x) => x.id === restaurantId).is_open, false);
    const items = [{ id: pizza.id, quantity: 1 }];
    const asap = await order(items);
    assert.equal(asap.status, 409);
    assert.match(asap.data.error, /Book a delivery for later/);
    const { data: slots } = await customer('GET', `/orders/slots?restaurantId=${restaurantId}`);
    assert.ok(slots.length > 0);
    assert.equal((await order(items, { scheduledFor: slots[0] })).status, 201);
    assert.equal((await kitchen('GET', '/kitchen')).data.restaurant.is_open_now, false);
    // The restaurant's own switch still stops every order.
    await admin('PATCH', `/admin/restaurants/${restaurantId}`, { is_open: false });
    assert.equal((await order(items, { scheduledFor: slots[0] })).status, 409);
  } finally {
    await setHours('00:00', '00:00');
    await admin('PATCH', `/admin/restaurants/${restaurantId}`, { is_open: true });
  }
});

test('the restaurant and the admin set the hours', async () => {
  for (const bad of [{ opens_at: '25:00', closes_at: '10:00' }, { opens_at: '9:00', closes_at: '22:00' }, { opens_at: 900, closes_at: '22:00' }]) {
    assert.equal((await kitchen('PUT', '/kitchen/hours', bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await kitchen('PUT', '/kitchen/hours', { opens_at: '18:00', closes_at: '02:00' })).status, 204);
  assert.deepEqual((({ opens_at, closes_at }) => [opens_at, closes_at])((await customer('GET', `/restaurants/${restaurantId}`)).data), ['18:00', '02:00']);
  assert.equal((await customer('PUT', '/kitchen/hours', { opens_at: '10:00', closes_at: '11:00' })).status, 403);
  await setHours('00:00', '00:00');
});

test('the bill adds packaging, a platform fee, and a fee on small orders', async () => {
  await pool.query('UPDATE restaurants SET packaging_fee = 15 WHERE id = $1', [restaurantId]);
  try {
    const small = await quote([{ id: lemonade.id, quantity: 1 }]);
    assert.deepEqual(small.fees, [{ name: 'Packaging', amount: 15 }, { name: 'Platform fee', amount: 5 }, { name: 'Small order fee, under ₹149', amount: 20 }]);
    assert.equal(small.total, small.subtotal + small.delivery_fee + small.tax + 40);
    const usual = await quote([{ id: pizza.id, quantity: 1 }]);
    assert.deepEqual(usual.fees.map((f) => f.name), ['Packaging', 'Platform fee']);
    const { data: { id } } = await order([{ id: pizza.id, quantity: 1 }]);
    const saved = (await customer('GET', `/orders/${id}`)).data;
    assert.deepEqual([saved.fees, saved.total], [usual.fees, usual.total]);
  } finally {
    await pool.query('UPDATE restaurants SET packaging_fee = 0 WHERE id = $1', [restaurantId]);
  }
});

test('a rain fee goes to the agent, only on deliveries now, and is not counted as sales', async () => {
  assert.equal((await customer('PUT', '/admin/dashboard/rain', { rain_fee_on: true })).status, 403);
  assert.equal((await admin('PUT', '/admin/dashboard/rain', { rain_fee_on: true })).status, 204);
  try {
    assert.equal((await admin('GET', '/admin/dashboard')).data.rain_fee_on, true);
    const items = [{ id: pizza.id, quantity: 1 }];
    assert.deepEqual((await quote(items)).fees.at(-1), { name: 'Rain fee', amount: 20 });
    const { data: slots } = await customer('GET', `/orders/slots?restaurantId=${restaurantId}`);
    assert.ok(!(await quote(items, { scheduledFor: slots[0] })).fees.some((f) => f.name === 'Rain fee'));
    const sales = async () => (await admin('GET', '/admin/dashboard')).data.daily.at(-1).sales;
    const before = await sales();
    const { data: { id } } = await order(items);
    const { rows: [saved] } = await pool.query("UPDATE orders SET status = 'delivered', delivered_at = now() WHERE id = $1 RETURNING total, agent_bonus", [id]);
    assert.equal(saved.agent_bonus, 20);
    assert.equal(await sales(), before + saved.total - 20);
  } finally {
    await admin('PUT', '/admin/dashboard/rain', { rain_fee_on: false });
  }
});

test('the times offered at checkout allow for this customer\'s own ride, so each can be ordered', async () => {
  const farId = (await customer('POST', '/addresses', { label: 'Work', line: 'Flat 12, Lotus Towers', area: 'Patia', lat: 20.355, lng: 85.8165 })).data.id;
  // Opening in 2 hours and closing half an hour ago, as when the times near the last delivery of the day were refused.
  await setHours(clockTime(minuteInIndia() + 120), clockTime(minuteInIndia() - 30));
  try {
    const items = [{ id: lemonade.id, quantity: 1 }];
    const near = (await quote(items)).restaurant;
    const far = (await quote(items, { addressId: farId })).restaurant;
    assert.ok(far.eta_minutes > near.eta_minutes, 'the far address has a longer ride');
    assert.ok(far.slots.length > 0);
    for (const slot of [far.slots[0], far.slots.at(-1)]) {
      const placed = await order(items, { addressId: farId, scheduledFor: slot });
      assert.equal(placed.status, 201, `${slot}: ${placed.data.error}`);
      const { rows: [saved] } = await pool.query('SELECT starts_at FROM orders WHERE id = $1', [placed.data.id]);
      assert.equal(saved.starts_at.getTime(), Date.parse(slot) - far.eta_minutes * 60_000, 'the kitchen starts early enough for the ride');
    }
  } finally {
    await setHours('00:00', '00:00');
  }
});
