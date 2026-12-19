import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), customer = browser(), other = browser(), kitchen = browser(), guest = browser();
const owner = { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' };
let restaurantId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { name: 'Asha Private', phone: '9876543210', password: 'password1', email: 'c@example.com', role: 'customer' });
  await other('POST', '/auth/signup', { name: 'Sam', phone: '9876543212', password: 'password1', email: 's@example.com', role: 'customer' });
  restaurantId = (await customer('GET', '/restaurants')).data.find((r) => r.name.startsWith('Forno')).id;
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, owner);
  await kitchen('POST', '/auth/login', owner);
});

const quote = (amount, who = customer) => who('GET', `/dining-bills/quote?restaurantId=${restaurantId}&amount=${amount}`);
const pay = (body, who = customer) => who('POST', '/dining-bills', { restaurantId, from: 'demo', requestId: randomBytes(16).toString('hex'), ...body });

test('the bill is worked out with the dining discount, and Gold adds more', async () => {
  assert.equal((await guest('GET', `/dining-bills/quote?restaurantId=${restaurantId}`)).status, 401);
  assert.equal((await kitchen('GET', `/dining-bills/quote?restaurantId=${restaurantId}`)).status, 403);
  assert.equal((await customer('GET', '/dining-bills/quote?restaurantId=99999')).status, 404);
  for (const amount of [99, 20001, 'abc', '']) assert.equal((await quote(amount)).status, 400, String(amount));

  const { data } = await quote(1000);
  assert.equal(data.restaurant.name, 'Forno Rosso');
  assert.equal(data.restaurant.owner_id, undefined);
  assert.deepEqual(data.bill, { amount: 1000, discount: 100, gold_discount: 0, gold_could_save: 90, to_pay: 900 });
  assert.deepEqual((await quote(5000)).data.bill, { amount: 5000, discount: 300, gold_discount: 0, gold_could_save: 200, to_pay: 4700 }, 'both are capped');
  assert.equal((await customer('GET', `/dining-bills/quote?restaurantId=${restaurantId}`)).data.bill, null);

  await pool.query("UPDATE users SET gold_until = now() + interval '30 days' WHERE email = 's@example.com'");
  assert.deepEqual((await quote(1000, other)).data.bill, { amount: 1000, discount: 100, gold_discount: 90, gold_could_save: 0, to_pay: 810 });
  assert.equal((await pay({ amount: 1000, toPay: 810 }, other)).status, 201);
});

test('paying a bill charges once, and the restaurant sees it and is paid for it', async () => {
  for (const [body, why] of [[{ amount: 50, toPay: 45 }, 'too small'], [{ amount: 1000, toPay: 900, from: 'card' }, 'unknown payment'], [{ amount: 1000, toPay: 900, requestId: 'x' }, 'bad request id']]) {
    assert.equal((await pay(body)).status, 400, why);
  }
  assert.equal((await pay({ amount: 1000, toPay: 1000 })).status, 409, 'the amount changed');
  assert.equal((await pay({ amount: 1000, toPay: 900, from: 'wallet' })).status, 409, 'empty wallet');

  await customer('POST', '/wallet/add', { amount: 1000 });
  const requestId = randomBytes(16).toString('hex');
  const first = await pay({ amount: 1000, toPay: 900, from: 'wallet', requestId });
  assert.equal(first.status, 201);
  assert.deepEqual([first.data.paid, first.data.restaurant_name], [900, 'Forno Rosso']);
  const again = await pay({ amount: 1000, toPay: 900, from: 'wallet', requestId });
  assert.deepEqual([again.status, again.data.id], [200, first.data.id], 'a repeated click is not charged again');
  assert.equal((await customer('GET', '/wallet')).data.balance, 100);
  assert.equal((await customer('GET', '/wallet')).data.entries[0].kind, 'dining');
  assert.equal((await pay({ amount: 400, toPay: 360 })).status, 201, 'demo payment');

  const mine = (await customer('GET', '/dining-bills')).data;
  assert.deepEqual(mine.map((b) => b.paid), [360, 900]);
  assert.equal((await other('GET', '/dining-bills')).data.length, 1);

  const { bills, today } = (await kitchen('GET', '/kitchen/bills')).data;
  assert.deepEqual(bills.map((b) => b.customer_name), ['Asha', 'Asha', 'Sam']);
  assert.equal(today.bills, 3);
  // The restaurant gets the bill less its own 10%; the Gold extra is Tomato's.
  assert.equal(today.takings, 900 + 900 + 360);
  const week = (await kitchen('GET', '/kitchen/payouts')).data.weeks[0];
  assert.equal(week.dining, 2160);
  assert.equal(week.commission, Math.round(((week.sales + 2160) * 20) / 100));
  assert.equal((await customer('GET', '/kitchen/bills')).status, 403);

  for (let i = 0; i < 50 && !(await kitchen('GET', '/notifications')).data.items.length; i++) await wait(20);
  assert.match((await kitchen('GET', '/notifications')).data.items.at(-1).title, /^Bill #\d+ paid: ₹1000$/);
});

test('a bill cannot be paid through Tomato while the restaurant is closed', async () => {
  await pool.query('UPDATE restaurants SET is_open = false WHERE id = $1', [restaurantId]);
  const { data } = await quote(500);
  assert.equal(data.restaurant.is_open, false);
  const closed = await pay({ amount: 500, toPay: 450 });
  assert.equal(closed.status, 409);
  assert.match(closed.data.error, /closed/);
  await pool.query('UPDATE restaurants SET is_open = true WHERE id = $1', [restaurantId]);
});
