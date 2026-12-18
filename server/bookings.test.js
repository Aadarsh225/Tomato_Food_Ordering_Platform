import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { tableSlots } from './schedule.js';

const admin = browser(), customer = browser(), stranger = browser(), kitchen = browser(), otherKitchen = browser(), guest = browser();
const owner = { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' };
let restaurantId, otherId, slots;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  const person = { phone: '9876543210', password: 'password1' };
  await customer('POST', '/auth/signup', { ...person, name: 'Riya Das', email: 'riya@example.com', role: 'customer' });
  await stranger('POST', '/auth/signup', { ...person, name: 'Sam', email: 'sam@example.com', role: 'customer' });
  const { data } = await customer('GET', '/restaurants');
  restaurantId = data.find((r) => r.name.startsWith('Forno')).id;
  otherId = data.find((r) => r.id !== restaurantId).id;
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, owner);
  await admin('POST', `/admin/restaurants/${otherId}/login`, { ...owner, email: 'other@example.com' });
  await kitchen('POST', '/auth/login', owner);
  await otherKitchen('POST', '/auth/login', { ...owner, email: 'other@example.com' });
  slots = (await guest('GET', `/bookings/slots?restaurantId=${restaurantId}`)).data;
});

const book = (who, extra) => who('POST', '/bookings', { restaurantId, startsAt: slots[0], guests: 4, ...extra });

test('table times are half hours for lunch and dinner, within the hours, up to a week ahead', () => {
  const now = Date.parse('2026-12-17T10:10:00+05:30');
  const list = tableSlots({ opens_at: '12:00', closes_at: '23:00' }, now);
  assert.equal(list[0], new Date('2026-12-17T12:00:00+05:30').toISOString());
  assert.equal(list.at(-1), new Date('2026-12-23T22:30:00+05:30').toISOString());
  assert.equal(list.length, 7 * 22);
  // Open all day still means lunch and dinner times only, and at least an hour from now.
  const late = tableSlots({ opens_at: '00:00', closes_at: '00:00' }, Date.parse('2026-12-17T21:20:00+05:30'));
  assert.equal(late[0], new Date('2026-12-17T22:30:00+05:30').toISOString());
  assert.equal(late[1], new Date('2026-12-18T11:00:00+05:30').toISOString());
});

test('a customer books a table, and the restaurant confirms it', async () => {
  assert.equal((await book(guest)).status, 401);
  for (const [extra, why] of [[{ guests: 0 }, 'no guests'], [{ guests: 21 }, 'too many'], [{ guests: '4' }, 'not a number'], [{ note: 'x'.repeat(151) }, 'long note']]) {
    assert.equal((await book(customer, extra)).status, 400, why);
  }
  assert.equal((await book(customer, { startsAt: new Date(Date.now() + 60_000).toISOString() })).status, 409, 'too soon');
  assert.equal((await book(customer, { restaurantId: 99999 })).status, 404);

  const created = await book(customer, { note: 'Window seat please' });
  assert.equal(created.status, 201);
  assert.equal((await book(customer)).status, 409, 'the same table twice');
  const [mine] = (await customer('GET', '/bookings')).data;
  assert.equal(mine.status, 'requested');
  assert.match(mine.code, /^\d{6}$/);
  assert.equal(mine.restaurant_name.startsWith('Forno'), true);
  assert.deepEqual((await stranger('GET', '/bookings')).data, []);

  const listed = (await kitchen('GET', '/kitchen/bookings')).data;
  assert.deepEqual([listed[0].customer_name, listed[0].guests, listed[0].note], ['Riya', 4, 'Window seat please']);
  assert.equal(listed[0].phone, undefined, 'the restaurant does not see the phone number');
  assert.deepEqual((await otherKitchen('GET', '/kitchen/bookings')).data, []);
  assert.equal((await otherKitchen('POST', `/kitchen/bookings/${created.data.id}/confirm`)).status, 409, 'not their booking');
  assert.equal((await kitchen('POST', `/kitchen/bookings/${created.data.id}/maybe`)).status, 404);
  assert.equal((await kitchen('POST', `/kitchen/bookings/${created.data.id}/confirm`)).status, 204);
  assert.equal((await kitchen('POST', `/kitchen/bookings/${created.data.id}/decline`)).status, 409, 'already answered');
  assert.equal((await customer('GET', '/bookings')).data[0].status, 'confirmed');

  assert.equal((await stranger('POST', `/bookings/${created.data.id}/cancel`)).status, 409, 'not their booking');
  assert.equal((await customer('POST', `/bookings/${created.data.id}/cancel`)).status, 204);
  assert.equal((await customer('POST', `/bookings/${created.data.id}/cancel`)).status, 409, 'already cancelled');
  assert.equal((await book(customer)).status, 201, 'the time is free again');
});

test('a declined or past booking cannot change, and a closed restaurant takes no bookings', async () => {
  const { data: { id } } = await book(stranger, { startsAt: slots[1], guests: 2 });
  assert.equal((await kitchen('POST', `/kitchen/bookings/${id}/decline`)).status, 204);
  assert.equal((await stranger('POST', `/bookings/${id}/cancel`)).status, 409);

  const { data: { id: pastId } } = await book(stranger, { startsAt: slots[2], guests: 2 });
  await pool.query("UPDATE table_bookings SET starts_at = now() - interval '1 hour' WHERE id = $1", [pastId]);
  assert.equal((await kitchen('POST', `/kitchen/bookings/${pastId}/confirm`)).status, 409);
  assert.equal((await stranger('POST', `/bookings/${pastId}/cancel`)).status, 409);

  await kitchen('PUT', '/kitchen/open', { is_open: false });
  assert.equal((await book(stranger, { startsAt: slots[3] })).status, 409);
  await kitchen('PUT', '/kitchen/open', { is_open: true });
});
