import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { browser, pool } from './test-app.js';

const admin = browser(), customer = browser(), stranger = browser(), agent = browser(), guest = browser();
let cart, agentId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  const person = { phone: '9876543210', password: 'password1' };
  await customer('POST', '/auth/signup', { ...person, name: 'Riya Das', email: 'riya@example.com', role: 'customer' });
  await stranger('POST', '/auth/signup', { ...person, name: 'Sam', email: 'sam@example.com', role: 'customer' });
  agentId = (await agent('POST', '/auth/signup', { ...person, name: 'Imran', email: 'imran@example.com', role: 'agent', vehicle: 'Scooter' })).data.id;
  await admin('PATCH', `/admin/agents/${agentId}`, { status: 'active' });
  await agent('PUT', '/agent/online', { online: true });
  const addressId = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
  const [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  const { menu } = (await customer('GET', `/restaurants/${restaurantId}`)).data;
  cart = { restaurantId, items: [{ id: menu[0].id, quantity: 1 }], addressId };
});

async function delivered() {
  const { data: { total } } = await customer('POST', '/orders/quote', cart);
  const { data: { id } } = await customer('POST', '/orders', { ...cart, total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') });
  for (const status of ['confirmed', 'preparing', 'ready']) await admin('POST', `/admin/orders/${id}/status`, { status });
  await agent('POST', `/agent/orders/${id}/accept`);
  await agent('POST', `/agent/orders/${id}/pickup`);
  const { rows: [{ delivery_code: code }] } = await pool.query('SELECT delivery_code FROM orders WHERE id = $1', [id]);
  assert.equal((await agent('POST', `/agent/orders/${id}/deliver`, { code })).status, 204);
  return id;
}

/** Notifications are saved without holding up the request, so wait for them. */
async function inbox(who, count) {
  for (let i = 0; i < 50; i++) {
    const { data } = await who('GET', '/notifications');
    if (data.items.length >= count) return data;
    await wait(20);
  }
  throw new Error(`Expected ${count} notifications`);
}

test('a tip can be added once after delivery, and the agent is told and paid', async () => {
  const id = await delivered();
  const { rows: [{ agent_earning: before }] } = await pool.query('SELECT agent_earning FROM orders WHERE id = $1', [id]);
  const tip = (who, body) => who('POST', `/orders/${id}/tip`, { amount: 30, from: 'demo', ...body }).then((r) => r.status);
  for (const [body, why] of [[{ amount: 5 }, 'too small'], [{ amount: 501 }, 'too large'], [{ amount: '30' }, 'not a number'], [{ from: 'card' }, 'unknown payment']]) {
    assert.equal(await tip(customer, body), 400, why);
  }
  assert.equal(await tip(stranger), 404);
  assert.equal(await tip(customer, { from: 'wallet' }), 409, 'empty wallet');
  await customer('POST', '/wallet/add', { amount: 100 });
  assert.equal(await tip(customer, { from: 'wallet' }), 204);
  assert.equal(await tip(customer), 409, 'once per order');

  assert.equal((await customer('GET', '/wallet')).data.balance, 70);
  const order = (await customer('GET', `/orders/${id}`)).data;
  assert.deepEqual([order.tip_after, order.status], [30, 'delivered']);
  const { rows: [after] } = await pool.query('SELECT agent_earning, total FROM orders WHERE id = $1', [id]);
  assert.equal(after.agent_earning, before + 30);
  assert.equal(after.total, order.total, 'the total and the sales are unchanged');
  const week = (await agent('GET', '/agent/earnings?weeksAgo=0')).data;
  assert.equal(week.deliveries.find((d) => d.id === id).tip, 30);

  const { items } = await inbox(agent, 1);
  assert.equal(items[0].title, 'You got a ₹30 tip');
  assert.equal(items[0].url, '/agent/earnings');

  const old = await delivered();
  await pool.query("UPDATE orders SET delivered_at = now() - interval '8 days' WHERE id = $1", [old]);
  assert.equal((await customer('POST', `/orders/${old}/tip`, { amount: 30, from: 'demo' })).status, 409, 'too long ago');
});

test('the inbox lists a person\'s own notifications, without chat messages, and marks them read', async () => {
  assert.equal((await guest('GET', '/notifications')).status, 401);
  const { rows: [{ id: riyaId }] } = await pool.query("SELECT id FROM users WHERE email = 'riya@example.com'");
  const { notifyUser } = await import('./live.js');
  notifyUser(riyaId, { title: 'Your order was delivered', body: 'Forno Rosso', url: '/orders/1' });
  notifyUser(riyaId, { title: 'Imran', body: 'I am at the gate', url: '/orders/1', chat: 1 });
  notifyUser(riyaId, { title: 'Your table is confirmed', body: 'Sat, 7:30 pm', url: '/dining' });

  const first = await inbox(customer, 2);
  await wait(100);
  const { unread, items } = (await customer('GET', '/notifications')).data;
  assert.deepEqual(items.map((n) => n.title), ['Your table is confirmed', 'Your order was delivered'], 'newest first, no chat');
  assert.equal(unread, 2);
  assert.equal(first.unread, 2);
  assert.deepEqual((await stranger('GET', '/notifications')).data.items, []);

  assert.equal((await customer('POST', '/notifications/read')).status, 204);
  const read = (await customer('GET', '/notifications')).data;
  assert.equal(read.unread, 0);
  assert.ok(read.items.every((n) => n.is_read));
});

test('only the latest 100 notifications are kept', async () => {
  const { rows: [{ id: samId }] } = await pool.query("SELECT id FROM users WHERE email = 'sam@example.com'");
  await pool.query("INSERT INTO notifications (user_id, title) SELECT $1, 'Old ' || n FROM generate_series(1, 120) n", [samId]);
  const { notifyUser } = await import('./live.js');
  notifyUser(samId, { title: 'Newest', body: '', url: '/' });
  await inbox(stranger, 1);
  for (let i = 0; i < 50; i++) {
    const { rows: [{ count }] } = await pool.query('SELECT count(*)::int FROM notifications WHERE user_id = $1', [samId]);
    if (count <= 101) break;
    await wait(20);
  }
  const { rows: [{ count }] } = await pool.query('SELECT count(*)::int FROM notifications WHERE user_id = $1', [samId]);
  assert.ok(count <= 101, `kept ${count}`);
  assert.equal((await stranger('GET', '/notifications')).data.items[0].title, 'Newest');
});
