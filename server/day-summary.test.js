import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { pool } from './test-app.js';
import { daySummary, sendDaySummary, summaryNote } from './day-summary.js';

// A day far ahead, so the app's own check, running on today's date, never reaches it.
const DAY = '2030-01-15';
const at = (time) => Date.parse(`${DAY}T${time}:00+05:30`);
let customerId;

before(async () => {
  [{ id: customerId }] = (await pool.query(
    "INSERT INTO users (name, email, phone, password_hash, role, created_at) VALUES ('Riya', 'r@example.com', '9876543210', 'x', 'customer', $1) RETURNING id",
    [new Date(at('10:00'))],
  )).rows;
  const order = async (status, { late = false, total = 300 } = {}) => {
    const created = new Date(at('12:00'));
    const delivered = status === 'delivered' ? new Date(at('12:40')) : null;
    const promised = new Date(at(late ? '12:15' : '13:00'));
    const { rows: [{ id }] } = await pool.query(
      `INSERT INTO orders (customer_id, restaurant_id, address, area, payment_method, subtotal, delivery_fee, tax, total, delivery_code, request_id, status, created_at, delivered_at, promised_by)
       VALUES ($1, 1, '12 Temple Road', 'Patia', 'cod', $2, 0, 0, $2, '1234', $3, $4, $5, $6, $7) RETURNING id`,
      [customerId, total, randomBytes(16).toString('hex'), status, created, delivered, promised],
    );
    return id;
  };
  await order('delivered', { total: 500 });
  const late = await order('delivered', { total: 700, late: true });
  await order('cancelled');
  await order('awaiting_payment');
  await pool.query("INSERT INTO support_requests (order_id, problem, created_at) VALUES ($1, 'late', $2)", [late, new Date(at('13:00'))]);
});

test("the day's summary counts orders, sales and problems in India time", async () => {
  const s = await daySummary(DAY);
  assert.deepEqual(s, { day: DAY, orders: 3, delivered: 2, sales: 1200, cancelled: 1, late: 1, help: 1, new_customers: 1 });
  assert.deepEqual(summaryNote(s), {
    title: 'Tomato on Tue, 15 Jan: 3 orders, ₹1,200 in sales',
    body: '2 delivered, 1 cancelled, 1 late, 1 help request, 1 new customer.',
    url: '/admin/reports',
  });
});

test('admins are told once, after 11:30 pm, or the morning after if the app was off', async () => {
  await pool.query("UPDATE settings SET day_summary_for = $1::date - 1", [DAY]);
  assert.equal(await sendDaySummary(at('23:00')), null, 'too early');
  assert.equal((await sendDaySummary(at('23:31'))).orders, 3);
  assert.equal(await sendDaySummary(at('23:50')), null, 'only once');
  await new Promise((resolve) => setTimeout(resolve, 300));
  const { rows } = await pool.query("SELECT n.title FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.role = 'admin' AND n.title LIKE 'Tomato on %'");
  assert.deepEqual(rows.map((r) => r.title), ['Tomato on Tue, 15 Jan: 3 orders, ₹1,200 in sales']);

  await pool.query("UPDATE settings SET day_summary_for = $1::date - 1", [DAY]);
  const nextMorning = Date.parse('2030-01-16T08:00:00+05:30');
  assert.equal((await sendDaySummary(nextMorning)).day, DAY, 'a missed day is sent when the app is back');
  await pool.query("UPDATE settings SET day_summary_for = '2030-01-16'");
  assert.equal((await sendDaySummary(Date.parse('2030-01-17T23:40:00+05:30'))).orders, 0, 'a day without orders is claimed');
});
