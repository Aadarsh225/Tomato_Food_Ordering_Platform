import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, beforeEach, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser();
const customer = browser();
const imran = browser();
const sunita = browser();
const ids = {};
let cart;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  const person = { phone: '9876543210', password: 'password1' };
  await customer('POST', '/auth/signup', { ...person, name: 'Riya Das', email: 'riya@example.com', role: 'customer' });
  for (const [name, call] of [['imran', imran], ['sunita', sunita]]) {
    const { data } = await call('POST', '/auth/signup', { ...person, name, email: `${name}@example.com`, role: 'agent', vehicle: 'Scooter' });
    ids[name] = data.id;
  }
  assert.equal((await imran('GET', '/agent')).status, 403, 'pending agents cannot work');
  for (const id of Object.values(ids)) await admin('PATCH', `/admin/agents/${id}`, { status: 'active' });
  const address = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data;
  const [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  const { menu } = (await customer('GET', `/restaurants/${restaurantId}`)).data;
  cart = { restaurantId, items: [{ id: menu[0].id, quantity: 1 }], addressId: address.id, total: 354 };
});

beforeEach(async () => {
  await pool.query('DELETE FROM orders');
  for (const call of [imran, sunita]) await call('PUT', '/agent/online', { online: true });
});

async function order(...statuses) {
  const { data } = await customer('POST', '/orders', { ...cart, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') });
  for (const status of statuses) await admin('POST', `/admin/orders/${data.id}/status`, { status });
  return data.id;
}
const openToAll = (id) => admin('POST', `/admin/orders/${id}/offer`, { agentId: null });
const READY = ['confirmed', 'preparing', 'ready'];
const act = async (call, id, action, body) => (await call('POST', `/agent/orders/${id}/${action}`, body)).status;
const offersOf = async (call) => (await call('GET', '/agent')).data.offers.map((o) => o.id);
const codeOf = async (id) => (await customer('GET', `/orders/${id}`)).data.delivery_code;

test('an order goes from offer to delivered, and the agent is paid', async () => {
  const id = await order(...READY);
  assert.equal(await act(imran, id, 'accept'), 204);
  assert.equal(await act(imran, id, 'deliver', { code: await codeOf(id) }), 409, 'not picked up yet');
  assert.equal(await act(imran, id, 'pickup'), 204);
  assert.equal((await customer('GET', `/orders/${id}`)).data.agent_name, 'imran');
  assert.equal(await act(imran, id, 'deliver', { code: await codeOf(id) }), 204);

  const { data } = await customer('GET', `/orders/${id}`);
  assert.deepEqual([data.status, data.payment_status, data.agent_phone], ['delivered', 'paid', null]);
  const work = (await imran('GET', '/agent')).data;
  assert.deepEqual(work.earnings, { total: 40, deliveries: 1, today: 40, today_deliveries: 1 });
  assert.equal(work.delivery, null);
});

test('offers appear only to online agents after confirmation, without private details', async () => {
  const id = await order();
  assert.deepEqual(await offersOf(imran), []);
  await admin('POST', `/admin/orders/${id}/status`, { status: 'confirmed' });
  const { offers } = (await imran('GET', '/agent')).data;
  assert.deepEqual(offers.map((o) => o.id), [id]);
  const raw = JSON.stringify(offers);
  for (const secret of ['Temple Road', 'Riya', '9876543210', 'delivery_code']) assert.ok(!raw.includes(secret), secret);
  await imran('PUT', '/agent/online', { online: false });
  assert.deepEqual(await offersOf(imran), []);
  assert.equal(await act(imran, id, 'accept'), 409);
});

test('the accepted delivery never shows the agent the code', async () => {
  const id = await order('confirmed');
  await act(imran, id, 'accept');
  const { delivery } = (await imran('GET', '/agent')).data;
  assert.equal(delivery.customer_name, 'Riya Das');
  assert.equal(delivery.delivery_code, undefined);
});

test('when two agents accept together, only one gets the order', async () => {
  const id = await order('confirmed');
  await openToAll(id);
  assert.deepEqual((await Promise.all([act(imran, id, 'accept'), act(sunita, id, 'accept')])).sort(), [204, 409]);
});

test('one agent cannot take two orders at once', async () => {
  const [a, b] = [await order('confirmed'), await order('confirmed')];
  for (const id of [a, b]) await openToAll(id);
  assert.deepEqual((await Promise.all([act(imran, a, 'accept'), act(imran, b, 'accept')])).sort(), [204, 409]);
});

test('a rejected order stays open to other agents', async () => {
  const id = await order('confirmed');
  assert.equal(await act(imran, id, 'reject'), 204);
  assert.deepEqual(await offersOf(imran), []);
  assert.deepEqual(await offersOf(sunita), [id]);
  assert.deepEqual((await admin('GET', '/admin/orders')).data.orders[0].rejected_by, ['imran']);
});

test('a direct offer is private until it is rejected', async () => {
  const id = await order('confirmed');
  await admin('POST', `/admin/orders/${id}/offer`, { agentId: ids.imran });
  assert.deepEqual(await offersOf(sunita), []);
  assert.equal(await act(sunita, id, 'accept'), 409);
  await act(imran, id, 'reject');
  assert.deepEqual(await offersOf(sunita), [id]);
});

test('agents cannot act on each other’s deliveries', async () => {
  const id = await order(...READY);
  await act(imran, id, 'accept');
  assert.equal(await act(sunita, id, 'pickup'), 404);
  await act(imran, id, 'pickup');
  assert.equal(await act(sunita, id, 'deliver', { code: await codeOf(id) }), 404);
  assert.equal((await customer('GET', '/agent')).status, 403);
});

test('five wrong codes lock the delivery until an admin completes it', async () => {
  const id = await order(...READY);
  await act(imran, id, 'accept');
  assert.equal((await admin('POST', `/admin/orders/${id}/complete`)).status, 409, 'not picked up yet');
  await act(imran, id, 'pickup');
  const code = await codeOf(id);
  const wrong = code === '0000' ? '1111' : '0000';
  for (let i = 0; i < 5; i++) assert.equal(await act(imran, id, 'deliver', { code: wrong }), 409);
  assert.equal(await act(imran, id, 'deliver', { code }), 409);
  assert.equal((await imran('GET', '/agent')).data.delivery.code_locked, true);
  assert.equal((await admin('POST', `/admin/orders/${id}/complete`)).status, 204);
  assert.equal((await customer('GET', `/orders/${id}`)).data.status, 'delivered');
});

test('logging out takes an agent offline', async () => {
  await sunita('POST', '/auth/logout');
  const { rows } = await pool.query('SELECT is_online FROM users WHERE id = $1', [ids.sunita]);
  assert.equal(rows[0].is_online, false);
  await sunita('POST', '/auth/login', { email: 'sunita@example.com', password: 'password1' });
});

test('earnings are grouped by day and week in India', async () => {
  const earn = async (deliveredAt, earning, paymentMethod = 'cod') => {
    const id = await order();
    await pool.query(
      `UPDATE orders SET status = 'delivered', agent_id = $1, agent_earning = $2, payment_method = $3, delivered_at = ${deliveredAt} WHERE id = $4`,
      [ids.imran, earning, paymentMethod, id],
    );
  };
  // Just inside and just outside this week: Monday starts at midnight in India.
  const monday = "(date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')";
  await earn(`${monday} + interval '1 minute'`, 40);
  await earn(`${monday} + interval '2 minutes'`, 46, 'online');
  await earn(`${monday} - interval '1 minute'`, 70);
  const week = async (n) => (await imran('GET', `/agent/earnings?weeksAgo=${n}`)).data;

  const now = await week(0);
  assert.equal(now.days.length, 7);
  assert.deepEqual([now.days[0].earned, now.days[0].deliveries, now.days[0].cash], [86, 2, 354]);
  assert.equal(now.days.slice(1).reduce((sum, d) => sum + d.earned, 0), 0);
  assert.deepEqual(now.deliveries.map((d) => [d.agent_earning, d.cash]), [[46, null], [40, 354]]);
  const last = await week(1);
  assert.deepEqual([last.days[6].earned, last.deliveries.length], [70, 1]);
  assert.equal((await sunita('GET', '/agent/earnings')).data.deliveries.length, 0);
  for (const bad of ['-1', '1.5', 'x', '53']) assert.equal((await imran('GET', `/agent/earnings?weeksAgo=${bad}`)).status, 400, bad);
  assert.equal((await customer('GET', '/agent/earnings')).status, 403);
});
