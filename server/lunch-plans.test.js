import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { notificationsSaved } from './live.js';
import { placeLunches } from './lunch-plans.js';

const asha = browser(), ravi = browser();
let ashaId, restaurantId, dish, addressId, planId;

// A fixed clock: India days from tomorrow, at a given time. Lunch at 12:30 is placed from 10:30.
const tomorrow = new Date(Date.now() + 5.5 * 3600_000 + 86_400_000).toISOString().slice(0, 10);
const at = (days, time) => new Date(Date.parse(`${tomorrow}T${time}:00+05:30`) + days * 86_400_000);
const isoDay = (date) => ((new Date(date.getTime() + 5.5 * 3600_000).getUTCDay() + 6) % 7) + 1;

const lunchOrders = async () => (await pool.query("SELECT id, scheduled_for, payment_status, wallet_used, total FROM orders WHERE customer_id = $1 AND gateway = 'wallet' ORDER BY id", [ashaId])).rows;
const notes = async () => (await notificationsSaved(), await pool.query('SELECT title, body, url FROM notifications WHERE user_id = $1 ORDER BY id', [ashaId])).rows;
const plan = async () => (await asha('GET', '/lunch-plans')).data.plans[0];

before(async () => {
  await asha('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  await ravi('POST', '/auth/signup', { name: 'Ravi', email: 'ravi@example.com', phone: '9876543212', password: 'password1', role: 'customer' });
  ({ rows: [{ id: ashaId }] } = await pool.query("SELECT id FROM users WHERE email = 'asha@example.com'"));
  [{ id: restaurantId }] = (await asha('GET', '/restaurants?q=forno')).data;
  dish = (await asha('GET', `/restaurants/${restaurantId}`)).data.menu.find((d) => d.name === 'Penne Arrabbiata');
  addressId = (await asha('POST', '/addresses', { label: 'Work', line: '4 Infocity', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
});

test('a customer sets up a lunch plan for chosen days and a time', async () => {
  const good = { restaurantId, itemId: dish.id, quantity: 1, addressId, weekdays: [1, 2, 3, 4, 5, 6, 7], time: '12:30' };
  for (const bad of [{ weekdays: [] }, { weekdays: [0] }, { weekdays: [1, 1] }, { time: '12:15' }, { time: '20:00' }, { quantity: 9 }, { itemId: 999999 }]) {
    assert.equal((await asha('POST', '/lunch-plans', { ...good, ...bad })).status, 400, JSON.stringify(bad));
  }
  assert.equal((await ravi('POST', '/lunch-plans', good)).status, 400, "someone else's address");
  assert.equal((await browser()('POST', '/lunch-plans', good)).status, 401);
  ({ id: planId } = (await asha('POST', '/lunch-plans', good)).data);
  const p = await plan();
  assert.deepEqual([p.dish_name, p.restaurant_name, p.time, p.weekdays, p.paused, p.address_label], ['Penne Arrabbiata', 'Forno Rosso', '12:30', [1, 2, 3, 4, 5, 6, 7], false, 'Work']);
  assert.ok(p.next_on, 'it says when the next lunch comes');
  assert.equal((await ravi('GET', '/lunch-plans')).data.plans.length, 0);
  assert.equal((await ravi('PATCH', `/lunch-plans/${planId}`, { paused: true })).status, 404);
  assert.equal((await ravi('DELETE', `/lunch-plans/${planId}`)).status, 404);
});

test('with too little in the wallet, nothing is ordered and the customer is told why', async () => {
  await placeLunches(at(0, '10:00'));
  assert.equal((await plan()).last_run_on, null, 'too early: not yet tried');
  await placeLunches(at(0, '10:45'));
  assert.equal((await lunchOrders()).length, 0);
  const p = await plan();
  assert.match(p.last_error, /wallet has ₹0/);
  assert.equal(p.last_run_on, tomorrow);
  assert.match((await notes()).at(-1).title, /could not be ordered/);
  await placeLunches(at(0, '11:00'));
  assert.equal((await notes()).filter((n) => /could not/.test(n.title)).length, 1, 'tried once a day');
});

test('with money in the wallet, lunch is booked for the time and paid from the wallet, once', async () => {
  await pool.query("INSERT INTO wallet_entries (user_id, amount, kind) VALUES ($1, 1000, 'added')", [ashaId]);
  await placeLunches(at(1, '10:45'));
  await placeLunches(at(1, '11:30'));
  const orders = await lunchOrders();
  assert.equal(orders.length, 1);
  assert.equal(orders[0].scheduled_for.toISOString(), at(1, '12:30').toISOString());
  assert.deepEqual([orders[0].payment_status, orders[0].total], ['paid', 0]);
  assert.ok(orders[0].wallet_used > 0);
  const { rows: [{ balance }] } = await pool.query('SELECT sum(amount)::int AS balance FROM wallet_entries WHERE user_id = $1', [ashaId]);
  assert.equal(balance, 1000 - orders[0].wallet_used);
  const note = (await notes()).at(-1);
  assert.match(note.title, /Lunch is ordered: Penne Arrabbiata/);
  assert.equal(note.url, `/orders/${orders[0].id}`);
  assert.equal((await plan()).last_order_id, orders[0].id);
  assert.equal((await asha('GET', `/orders/${orders[0].id}`)).status, 200);
});

test('a skipped day and a paused plan order nothing; resuming orders again', async () => {
  assert.equal((await asha('PATCH', `/lunch-plans/${planId}`, { skip: 'tomorrow' })).status, 400);
  // Skipping can only be within the coming week, counted from the real today.
  assert.equal((await asha('PATCH', `/lunch-plans/${planId}`, { skip: at(2, '12:00').toISOString().slice(0, 10) })).status, 204);
  await placeLunches(at(2, '10:45'));
  await asha('PATCH', `/lunch-plans/${planId}`, { paused: true });
  await placeLunches(at(3, '10:45'));
  assert.equal((await lunchOrders()).length, 1);
  await asha('PATCH', `/lunch-plans/${planId}`, { paused: false });
  await placeLunches(at(4, '10:45'));
  assert.equal((await lunchOrders()).length, 2);
});

test('only on its weekdays, at most 3 plans, and deleting stops it', async () => {
  const day = at(5, '10:45');
  const other = [1, 2, 3, 4, 5, 6, 7].filter((d) => d !== isoDay(day));
  await pool.query('UPDATE lunch_plans SET weekdays = $2 WHERE id = $1', [planId, other]);
  await placeLunches(day);
  assert.equal((await lunchOrders()).length, 2);
  const good = { restaurantId, itemId: dish.id, addressId, weekdays: [1], time: '13:00' };
  assert.equal((await asha('POST', '/lunch-plans', good)).status, 201);
  assert.equal((await asha('POST', '/lunch-plans', good)).status, 201);
  assert.equal((await asha('POST', '/lunch-plans', good)).status, 409);
  assert.equal((await asha('DELETE', `/lunch-plans/${planId}`)).status, 204);
  assert.equal((await asha('GET', '/lunch-plans')).data.plans.length, 2);
  assert.equal((await asha('GET', '/account/data')).data.lunch_plans.length, 2, 'in the data download');
});
