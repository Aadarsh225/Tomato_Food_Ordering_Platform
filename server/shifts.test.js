import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { SHIFTS, SHIFT_PLACES } from './shifts.js';

const admin = browser(), customer = browser(), near = browser(), far = browser();
const person = { phone: '9876543210', password: 'password1' };
const ids = {};
let restaurant, cart;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { ...person, name: 'Asha', email: 'asha@example.com', role: 'customer' });
  for (const [name, call] of [['near', near], ['far', far]]) {
    ids[name] = (await call('POST', '/auth/signup', { ...person, name, email: `${name}@example.com`, role: 'agent', vehicle: 'Scooter' })).data.id;
    await admin('PATCH', `/admin/agents/${ids[name]}`, { status: 'active' });
  }
  const [{ id }] = (await customer('GET', '/restaurants?q=forno')).data;
  restaurant = (await customer('GET', `/restaurants/${id}`)).data;
  const addressId = (await customer('POST', '/addresses', { label: 'Home', line: '1 Main Road', area: 'Patia', lat: restaurant.lat + 0.01, lng: restaurant.lng })).data.id;
  cart = { restaurantId: id, items: [{ id: restaurant.menu.find((d) => !d.sizes?.length).id, quantity: 1 }], addressId, paymentMethod: 'online' };
});

const shifts = async (call) => (await call('GET', '/agent/shifts')).data;
/** Runs the test with one shift stretched over the whole day and the others off, so it is the shift on now whatever the time. */
async function allDay(key, run) {
  const saved = SHIFTS.map((s) => ({ ...s }));
  for (const s of SHIFTS) Object.assign(s, s.key === key ? { from: 0, to: 24 } : { from: 24, to: 24 });
  try { await run(); } finally { SHIFTS.forEach((s, i) => Object.assign(s, saved[i])); }
}

test('agents book places on shifts for the next three days, and can cancel before they start', async () => {
  const days = await shifts(near);
  assert.equal(days.length, 3);
  assert.deepEqual(days[1].shifts.map((s) => [s.key, s.places_left, s.mine]), [['lunch', 5, false], ['evening', 5, false], ['dinner', 5, false]]);
  const tomorrow = { day: days[1].day, shift: 'dinner' };

  assert.equal((await near('POST', '/agent/shifts', tomorrow)).status, 204);
  assert.equal((await near('POST', '/agent/shifts', tomorrow)).status, 204, 'booking twice is harmless');
  const after = (await shifts(far))[1].shifts.find((s) => s.key === 'dinner');
  assert.deepEqual([after.places_left, after.mine], [SHIFT_PLACES - 1, false]);
  assert.equal((await shifts(near))[1].shifts.find((s) => s.key === 'dinner').mine, true);

  for (const bad of [{ day: '2020-01-01', shift: 'dinner' }, { day: days[1].day, shift: 'breakfast' }, {}]) {
    assert.equal((await near('POST', '/agent/shifts', bad)).status, 400);
  }
  assert.equal((await customer('POST', '/agent/shifts', tomorrow)).status, 403);

  // Full once every place is taken.
  const { rows: others } = await pool.query(
    "INSERT INTO users (name, email, phone, password_hash, role, status) SELECT 'Agent ' || n, 'agent' || n || '@example.com', '9876543210', 'x', 'agent', 'active' FROM generate_series(1, $1) n RETURNING id",
    [SHIFT_PLACES - 1],
  );
  for (const { id } of others) await pool.query('INSERT INTO agent_shifts (agent_id, day, shift) VALUES ($1, $2, $3)', [id, tomorrow.day, 'dinner']);
  const full = await far('POST', '/agent/shifts', tomorrow);
  assert.deepEqual([full.status, full.data.error], [409, 'This shift is full.']);

  assert.equal((await near('DELETE', '/agent/shifts', tomorrow)).status, 204);
  assert.equal((await far('POST', '/agent/shifts', tomorrow)).status, 204, 'the place is free again');

  await allDay('lunch', async () => {
    const today = { day: days[0].day, shift: 'lunch' };
    assert.equal((await near('POST', '/agent/shifts', today)).status, 204, 'a shift on now can be joined');
    assert.equal((await near('DELETE', '/agent/shifts', today)).status, 409, 'but not left');
  });
});

test('an agent on a booked shift is offered the order before a nearer agent who is not', async () => {
  for (const [call, km] of [[near, 0.001], [far, 0.03]]) {
    await call('PUT', '/agent/online', { online: true });
    await call('PUT', '/agent/position', { lat: restaurant.lat + km, lng: restaurant.lng });
  }
  const offeredTo = async () => {
    const { total } = (await customer('POST', '/orders/quote', cart)).data;
    const { data: { id } } = await customer('POST', '/orders', { ...cart, total, requestId: randomBytes(16).toString('hex') });
    await pool.query("UPDATE orders SET status = 'placed', payment_status = 'paid' WHERE id = $1", [id]);
    await admin('POST', `/admin/orders/${id}/status`, { status: 'confirmed' });
    const { rows: [o] } = await pool.query('SELECT offered_to FROM orders WHERE id = $1', [id]);
    await admin('POST', `/admin/orders/${id}/cancel`, { reason: 'Test finished' });
    return o.offered_to;
  };
  assert.equal(await offeredTo(), ids.near, 'nearest first when nobody is on a shift');
  await allDay('evening', async () => {
    const { day } = (await shifts(far))[0];
    await far('POST', '/agent/shifts', { day, shift: 'evening' });
    assert.equal(await offeredTo(), ids.far);
    assert.deepEqual((await far('GET', '/agent')).data.shift, { key: 'evening', label: 'Evening', from: 0, to: 24 });
    assert.equal((await near('GET', '/agent')).data.shift, null);
  });
});
