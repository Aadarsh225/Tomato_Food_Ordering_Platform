import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { SPONSOR_FEE, SPONSOR_SLOTS } from './sponsored.js';

const admin = browser(), customer = browser(), kitchen = browser();
const owner = { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' };
let restaurantId, weeks;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, owner);
  await kitchen('POST', '/auth/login', owner);
});

const sponsored = async () => (await customer('GET', '/restaurants')).data.find((r) => r.id === restaurantId).sponsored;

test('a restaurant asks for a coming week, once, and only admins answer', async () => {
  ({ weeks } = (await kitchen('GET', '/kitchen/sponsored')).data);
  assert.equal(weeks.length, 4);
  for (const week of ['2020-01-06', 'x', undefined]) assert.equal((await kitchen('POST', '/kitchen/sponsored', { week })).status, 400);
  const asked = await kitchen('POST', '/kitchen/sponsored', { week: weeks[0] });
  assert.deepEqual([asked.status, asked.data.status, asked.data.fee], [201, 'pending', SPONSOR_FEE]);
  assert.equal((await kitchen('POST', '/kitchen/sponsored', { week: weeks[0] })).status, 409);
  assert.equal((await customer('POST', `/admin/sponsored/${asked.data.id}`, { approve: true })).status, 403);
  assert.equal((await kitchen('GET', '/admin/sponsored')).status, 403);
  assert.equal(await sponsored(), false, 'not featured before approval');

  const list = (await admin('GET', '/admin/sponsored')).data.requests;
  assert.deepEqual(list.map((s) => [s.restaurant_id, s.status]), [[restaurantId, 'pending']]);
  assert.equal((await admin('POST', `/admin/sponsored/${asked.data.id}`, { approve: 'yes' })).status, 400);
  assert.equal((await admin('POST', `/admin/sponsored/${asked.data.id}`, { approve: false })).status, 204);
  assert.equal((await admin('POST', `/admin/sponsored/${asked.data.id}`, { approve: true })).status, 409, 'already answered');
  let note;
  for (let i = 0; i < 50 && !note; i++) {
    ({ rows: [note] } = await pool.query("SELECT title FROM notifications WHERE title LIKE '%not approved%'"));
    if (!note) await new Promise((r) => setTimeout(r, 20));
  }
  assert.ok(note, 'the owner hears back');
});

test('an approved week puts the restaurant on the home page and takes the fee off that week\'s payout', async () => {
  const { data: made } = await kitchen('POST', '/kitchen/sponsored', { week: weeks[1] });
  assert.equal((await admin('POST', `/admin/sponsored/${made.id}`, { approve: true })).status, 204);
  assert.equal(await sponsored(), false, 'not until its week starts');

  // Move it to this week, as if the week had come.
  await pool.query("UPDATE sponsorships SET week = date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata')::date WHERE id = $1", [made.id]);
  assert.equal(await sponsored(), true);
  const [thisWeek] = (await kitchen('GET', '/kitchen/payouts')).data.weeks;
  assert.deepEqual([thisWeek.sponsored, thisWeek.payout], [SPONSOR_FEE, -SPONSOR_FEE], 'no sales yet, so only the fee');

  const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const csv = (await admin('GET', `/admin/reports/payouts?from=${today}&to=${today}`)).data;
  assert.ok(csv.includes('Sponsored week'));
});

test(`a city has at most ${SPONSOR_SLOTS} sponsored restaurants a week`, async () => {
  const { rows } = await pool.query('SELECT r.id FROM restaurants r WHERE r.id <> $1 ORDER BY r.id', [restaurantId]);
  const week = weeks[2];
  const { rows: made } = await pool.query(
    "INSERT INTO sponsorships (restaurant_id, week, fee) SELECT unnest($1::int[]), $2, 100 RETURNING id", [rows.map((r) => r.id), week],
  );
  // Answered at the same time, so the limit must hold without racing.
  const answers = await Promise.all(made.map((s) => admin('POST', `/admin/sponsored/${s.id}`, { approve: true })));
  const approved = (await admin('GET', '/admin/sponsored')).data.requests.filter((s) => s.week === week && s.status === 'approved');
  const perCity = Object.values(Object.groupBy(approved, (s) => s.city)).map((list) => list.length);
  assert.ok(answers.some((a) => a.status === 409), 'some were refused');
  assert.ok(answers.every((a) => [204, 409].includes(a.status)));
  assert.ok(perCity.includes(SPONSOR_SLOTS) && perCity.every((n) => n <= SPONSOR_SLOTS), JSON.stringify(perCity));
});

test('the restaurant sees who saw its card, who tapped, and the orders that followed', async () => {
  const { randomBytes } = await import('node:crypto');
  const guest = browser(), other = browser();
  await other('POST', '/auth/signup', { name: 'Ravi', email: 'ravi@example.com', phone: '9876543212', password: 'password1', role: 'customer' });
  const report = (who, kind, ids = [restaurantId], visitor) => who('POST', '/sponsored', { kind, restaurantIds: ids, visitor });
  for (const body of [['look', [restaurantId]], ['view', ['x']], ['view', Array(21).fill(restaurantId)]]) assert.equal((await report(customer, ...body)).status, 400);
  assert.equal((await report(guest, 'view', [restaurantId], 'short')).status, 400, 'a logged-out visitor needs an ID');

  assert.equal((await report(customer, 'view')).status, 204);
  await report(customer, 'view');
  await report(guest, 'view', [restaurantId, 1], 'visitor-1234567890abcdef');
  await report(other, 'view');
  await report(customer, 'tap');

  const order = async (who) => {
    const address = (await who('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data;
    const dish = (await who('GET', `/restaurants/${restaurantId}`)).data.menu.find((d) => d.name === 'Penne Arrabbiata');
    const cart = { restaurantId, items: [{ id: dish.id, quantity: 2 }], addressId: address.id };
    const { total } = (await who('POST', '/orders/quote', cart)).data;
    return (await who('POST', '/orders', { ...cart, total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') })).data.id;
  };
  const tapped = await order(customer);
  const cancelled = await order(customer);
  await pool.query("UPDATE orders SET status = 'cancelled' WHERE id = $1", [cancelled]);
  await order(other); // saw it but never tapped

  const { rows: [{ subtotal }] } = await pool.query('SELECT subtotal FROM orders WHERE id = $1', [tapped]);
  const mine = (await kitchen('GET', '/kitchen/sponsored')).data.requests.find((r) => r.status === 'approved' && r.results);
  assert.deepEqual(mine.results, { views: 3, taps: 1, orders: 1, sales: subtotal });
  const seen = (await admin('GET', '/admin/sponsored')).data.requests.find((r) => r.id === mine.id);
  assert.deepEqual(seen.results, mine.results, 'the admin sees the same');
  assert.equal((await kitchen('GET', '/kitchen/sponsored')).data.requests.find((r) => r.status === 'declined').results, null);
});
