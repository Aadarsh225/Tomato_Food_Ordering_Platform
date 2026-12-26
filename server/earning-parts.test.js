import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), agent = browser();
let agentId, customerId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  agentId = (await agent('POST', '/auth/signup', { name: 'Sonu', email: 'a@example.com', phone: '9876543210', password: 'password1', role: 'agent', vehicle: 'Scooter' })).data.id;
  await admin('PATCH', `/admin/agents/${agentId}`, { status: 'active' });
  [{ id: customerId }] = (await pool.query("SELECT id FROM users WHERE role = 'admin' LIMIT 1")).rows;
});

/** A delivery this week: its earning holds the trip pay plus each extra, as the app stores it. */
async function delivered({ trip, tip = 0, tipAfter = 0, peak = 0, fees = 0 }) {
  await pool.query(
    `INSERT INTO orders (customer_id, restaurant_id, agent_id, address, area, payment_method, subtotal, delivery_fee, tax, total, delivery_code, request_id, status, delivered_at,
       tip, tip_after, peak_pay, agent_bonus, agent_earning)
     VALUES ($1, 1, $2, '12 Temple Road', 'Patia', 'online', 300, 35, 0, 335, '1234', $3, 'delivered', now(), $4, $5, $6, $7, $8)`,
    [customerId, agentId, randomBytes(16).toString('hex'), tip, tipAfter, peak, fees, trip + tip + tipAfter + peak + fees],
  );
}

test("an agent's week is split into trip pay, tips, rush hour pay, fees and goal bonuses", async () => {
  await delivered({ trip: 40, tip: 20 });
  await delivered({ trip: 55, tipAfter: 30, peak: 15 });
  await delivered({ trip: 35, fees: 25 });
  await pool.query("INSERT INTO agent_bonuses (agent_id, day, goal, amount) VALUES ($1, (now() AT TIME ZONE 'Asia/Kolkata')::date, 5, 50)", [agentId]);
  const { data } = await agent('GET', '/agent/earnings?weeksAgo=0');
  assert.deepEqual(data.parts, { trips: 130, tips: 50, tipped: 2, rush: 15, fees: 25, goals: 50 });
  const earned = data.days.reduce((sum, d) => sum + d.earned, 0);
  assert.equal(earned, 130 + 50 + 15 + 25 + 50, 'the parts add up to the week');
  assert.deepEqual((await agent('GET', '/agent/earnings?weeksAgo=1')).data.parts, { trips: 0, tips: 0, tipped: 0, rush: 0, fees: 0, goals: 0 });
});
