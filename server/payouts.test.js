import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), customer = browser(), agent = browser(), kitchen = browser();
const owner = { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' };
let restaurantId, agentId, orderId, lastWeek;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  agentId = (await agent('POST', '/auth/signup', { name: 'Imran', email: 'imran@example.com', phone: '9876543212', password: 'password1', role: 'agent', vehicle: 'Scooter' })).data.id;
  await admin('PATCH', `/admin/agents/${agentId}`, { status: 'active' });
  [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, owner);
  await kitchen('POST', '/auth/login', owner);
  const dish = (await customer('GET', `/restaurants/${restaurantId}`)).data.menu.find((d) => !d.sizes?.length);
  const addressId = (await customer('POST', '/addresses', { label: 'Home', line: '1 Main Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
  const cart = { restaurantId, addressId, items: [{ id: dish.id, quantity: 2 }] };
  const { total } = (await customer('POST', '/orders/quote', cart)).data;
  orderId = (await customer('POST', '/orders', { ...cart, total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') })).data.id;
  // Delivered on the Wednesday of last week, India time.
  ({ rows: [{ lastWeek }] } = await pool.query(`SELECT to_char(date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata')::date - 7, 'YYYY-MM-DD') AS "lastWeek"`));
  await pool.query(
    `UPDATE orders SET status = 'delivered', agent_id = $2, agent_earning = 45, delivered_at = ($3::date + 2 + time '13:00') AT TIME ZONE 'Asia/Kolkata' WHERE id = $1`,
    [orderId, agentId, lastWeek],
  );
});

test('an admin marks a finished week paid, once, at the amount worked out by Tomato', async () => {
  const { data } = await admin('GET', '/admin/payouts');
  assert.equal(data.week, lastWeek, 'the last finished week by default');
  assert.equal(data.weeks.length, 8);
  const shop = data.restaurants.find((r) => r.id === restaurantId);
  const { rows: [{ subtotal }] } = await pool.query('SELECT subtotal FROM orders WHERE id = $1', [orderId]);
  assert.deepEqual([shop.count, shop.amount, shop.paid], [1, subtotal - Math.round(subtotal * 0.2), null], 'sales less 20% commission');
  assert.deepEqual(data.agents.map((a) => [a.id, a.amount]), [[agentId, 45]]);
  // The agent pays in the customer's cash first, so all 45 is sent. Cash still held is the next test.
  assert.equal((await agent('POST', '/agent/cash/deposit')).status, 200);
  assert.equal((await admin('GET', '/admin/payouts')).data.agents[0].to_send, 45);

  const current = (await pool.query(`SELECT to_char(date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS w`)).rows[0].w;
  assert.equal((await admin('POST', '/admin/payouts', { kind: 'agent', id: agentId, week: current })).status, 400, 'the week is not over');
  assert.equal((await admin('POST', '/admin/payouts', { kind: 'agent', id: agentId, week: data.weeks[1] })).status, 409, 'nothing owed that week');
  assert.equal((await agent('POST', '/admin/payouts', { kind: 'agent', id: agentId, week: lastWeek })).status, 403);

  const paid = await admin('POST', '/admin/payouts', { kind: 'restaurant', id: restaurantId, week: lastWeek, reference: 'UTR 4471', amount: 1 });
  assert.deepEqual([paid.status, paid.data.amount], [201, shop.amount], 'the amount sent is ignored');
  assert.equal((await admin('POST', '/admin/payouts', { kind: 'restaurant', id: restaurantId, week: lastWeek })).status, 409, 'once');
  assert.equal((await admin('POST', '/admin/payouts', { kind: 'agent', id: agentId, week: lastWeek })).status, 201);

  const again = (await admin('GET', `/admin/payouts?week=${lastWeek}`)).data.restaurants.find((r) => r.id === restaurantId);
  assert.deepEqual([again.paid.amount, again.paid.reference], [shop.amount, 'UTR 4471']);
  const week = (await kitchen('GET', '/kitchen/payouts')).data.weeks.find((w) => w.week === lastWeek);
  assert.deepEqual([week.paid.amount, week.paid.reference], [shop.amount, 'UTR 4471']);
  assert.equal((await kitchen('GET', '/kitchen/payouts')).data.weeks[0].paid, null);
  assert.equal((await agent('GET', '/agent/earnings?weeksAgo=1')).data.paid.amount, 45);
  assert.equal((await agent('GET', '/agent/earnings?weeksAgo=0')).data.paid, null);

  let note;
  for (let i = 0; i < 50 && !note; i++) {
    [note] = (await pool.query('SELECT title, body FROM notifications WHERE user_id = $1', [agentId])).rows;
    if (!note) await new Promise((done) => setTimeout(done, 20));
  }
  assert.equal(note?.title, 'Tomato paid you ₹45');
});

/** A cash order of ₹500 that the agent delivered `weeks` weeks ago, earning them `earned`. */
async function cashOrder(weeks, earned) {
  await pool.query(
    `INSERT INTO orders (customer_id, restaurant_id, agent_id, address, area, payment_method, subtotal, delivery_fee, tax, total, delivery_code, request_id, status, agent_earning, delivered_at)
     SELECT customer_id, restaurant_id, agent_id, address, area, 'cod', 480, 20, 0, 500, '1234', $2, 'delivered', $3,
       (date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata')::date - 7 * $4::int + 2 + time '13:00') AT TIME ZONE 'Asia/Kolkata' FROM orders WHERE id = $1`,
    [orderId, randomBytes(16).toString('hex'), earned, weeks],
  );
  return (await admin('GET', '/admin/payouts')).data.weeks[weeks - 1];
}
const cashHeld = async () => (await agent('GET', '/agent')).data.cash.in_hand;

test("cash an agent still holds comes off their payout and then counts as deposited", async () => {
  // Earned 300, holds 200 of the 500 collected: 100 is sent.
  const week = await cashOrder(2, 300);
  await pool.query('INSERT INTO agent_deposits (agent_id, amount) VALUES ($1, 300)', [agentId]);
  assert.equal(await cashHeld(), 200);
  const due = (await admin('GET', `/admin/payouts?week=${week}`)).data.agents.find((a) => a.id === agentId);
  assert.deepEqual([due.amount, due.cash, due.to_send], [300, 200, 100]);
  const paid = await admin('POST', '/admin/payouts', { kind: 'agent', id: agentId, week, reference: 'UTR 9001' });
  assert.deepEqual(paid.data, { amount: 300, cash_kept: 200, sent: 100 });
  assert.equal(await cashHeld(), 0, 'the cash counts as deposited');
  assert.deepEqual((({ amount, cash_kept: kept }) => [amount, kept])((await agent('GET', '/agent/earnings?weeksAgo=2')).data.paid), [300, 200]);
  const { rows: [note] } = await pool.query("SELECT title, body FROM notifications WHERE user_id = $1 AND title = 'Tomato paid you ₹100'", [agentId]);
  assert.match(note.body, /₹200 of your ₹300 covered the customers' cash you held/);

  // Earned 100, holds 500: nothing is sent, and 400 is still held.
  const later = await cashOrder(3, 100);
  assert.deepEqual((await admin('POST', '/admin/payouts', { kind: 'agent', id: agentId, week: later })).data, { amount: 100, cash_kept: 100, sent: 0 });
  assert.equal(await cashHeld(), 400);
  const shown = (await admin('GET', `/admin/payouts?week=${later}`)).data.agents.find((a) => a.id === agentId);
  assert.deepEqual([shown.paid.amount, shown.paid.cash_kept], [100, 100]);
});
