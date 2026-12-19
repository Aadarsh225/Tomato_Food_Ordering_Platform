import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { before, test } from 'node:test';
import { PEAK, peakPay, peakUntil } from './incentives.js';
import { browser, pool } from './test-app.js';

const admin = browser(), customer = browser(), agent = browser();
let cart, agentId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  const person = { phone: '9876543210', password: 'password1' };
  await customer('POST', '/auth/signup', { ...person, name: 'Riya', email: 'riya@example.com', role: 'customer' });
  agentId = (await agent('POST', '/auth/signup', { ...person, name: 'Imran', email: 'imran@example.com', role: 'agent', vehicle: 'Scooter' })).data.id;
  await admin('PATCH', `/admin/agents/${agentId}`, { status: 'active' });
  await agent('PUT', '/agent/online', { online: true });
  const addressId = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
  const [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  cart = { restaurantId, items: [{ id: (await customer('GET', `/restaurants/${restaurantId}`)).data.menu[0].id, quantity: 1 }], addressId };
});

async function place() {
  const { data: { total } } = await customer('POST', '/orders/quote', cart);
  return (await customer('POST', '/orders', { ...cart, total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') })).data.id;
}
/** Orders this agent delivered earlier today, without going through every step. */
async function deliveredEarlier(count) {
  for (let i = 0; i < count; i++) {
    await pool.query("UPDATE orders SET status = 'delivered', agent_id = $1, agent_earning = 40, delivered_at = now() WHERE id = $2", [agentId, await place()]);
  }
}
/** One order picked up by the agent, ready to be delivered. */
async function pickedUp() {
  const id = await place();
  for (const status of ['confirmed', 'preparing', 'ready']) await admin('POST', `/admin/orders/${id}/status`, { status });
  await agent('POST', `/agent/orders/${id}/accept`);
  await agent('POST', `/agent/orders/${id}/pickup`);
  return id;
}
const code = async (id) => (await pool.query('SELECT delivery_code FROM orders WHERE id = $1', [id])).rows[0].delivery_code;

test('rush-hour pay follows the lunch and dinner hours in India', () => {
  const at = (india) => new Date(`2026-12-19T${india}:00+05:30`);
  assert.deepEqual(['11:59', '12:00', '14:59', '15:00', '18:59', '19:00', '21:59', '22:00', '03:00'].map((t) => peakPay(at(t), 15)), [0, 15, 15, 0, 0, 15, 15, 0, 0]);
  assert.deepEqual([peakUntil(at('13:10')), peakUntil(at('20:45')), peakUntil(at('16:00'))], [15, 22, null]);
});

test('daily goals pay a bonus once each, and rush-hour pay is added to the delivery', async () => {
  const home = async () => (await agent('GET', '/agent')).data;
  const before = await home();
  assert.deepEqual(before.incentives.goals.map((g) => [g.deliveries, g.bonus, g.reached]), [[5, 50, false], [10, 100, false]]);
  assert.equal(before.incentives.done, 0);

  await deliveredEarlier(4);
  const id = await pickedUp();
  PEAK.amount = 15;
  try {
    assert.equal((await agent('POST', `/agent/orders/${id}/deliver`, { code: await code(id) })).status, 204);
  } finally { PEAK.amount = 0; }
  const { rows: [order] } = await pool.query('SELECT agent_earning, peak_pay, delivered_at, tip, agent_bonus FROM orders WHERE id = $1', [id]);
  const peak = peakPay(order.delivered_at, 15);
  assert.equal(order.peak_pay, peak);
  const after = await home();
  assert.equal(after.incentives.done, 5);
  assert.deepEqual(after.incentives.goals.map((g) => g.reached), [true, false]);
  assert.equal(after.earnings.today, 4 * 40 + order.agent_earning + 50, 'the bonus is in today\'s earnings');
  assert.equal(order.agent_earning - peak - order.tip - order.agent_bonus > 0, true);

  const week = (await agent('GET', '/agent/earnings?weeksAgo=0')).data;
  const today = week.days.find((d) => d.deliveries > 0);
  assert.deepEqual([today.bonus, today.earned], [50, 4 * 40 + order.agent_earning + 50]);
  assert.equal(week.deliveries.find((d) => d.id === id).peak_pay, peak);

  // The second goal, reached through an admin completing the delivery.
  await deliveredEarlier(4);
  // Nine cash orders are past the cash limit, so the agent pays the cash in before taking another.
  assert.equal((await agent('POST', '/agent/cash/deposit')).status, 200);
  const tenth = await pickedUp();
  assert.equal((await admin('POST', `/admin/orders/${tenth}/complete`)).status, 204);
  const { rows } = await pool.query('SELECT goal, amount FROM agent_bonuses WHERE agent_id = $1 ORDER BY goal', [agentId]);
  assert.deepEqual(rows, [{ goal: 5, amount: 50 }, { goal: 10, amount: 100 }]);

  // An eleventh delivery reaches no new goal.
  const eleventh = await pickedUp();
  await agent('POST', `/agent/orders/${eleventh}/deliver`, { code: await code(eleventh) });
  assert.equal((await pool.query('SELECT count(*)::int FROM agent_bonuses')).rows[0].count, 2);

  for (let i = 0; i < 50 && (await agent('GET', '/notifications')).data.items.length < 2; i++) await wait(20);
  assert.deepEqual((await agent('GET', '/notifications')).data.items.map((n) => n.title), ['Goal reached: ₹100 bonus', 'Goal reached: ₹50 bonus']);
});
