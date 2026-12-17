import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';
import { io } from 'socket.io-client';
import { browser, pool, server } from './test-app.js';
import { sendNotifications } from './notify.js';

const people = { admin: browser(), kitchen: browser(), customer: browser(), stranger: browser(), agent: browser(), other: browser() };
const { admin, kitchen, customer, stranger, agent, other } = people;
const sockets = [];
const heard = {};
const ids = {};
let cart;

before(async () => {
  const person = { name: 'Riya Das', phone: '9876543210', password: 'password1' };
  const join = async (name, path, body) => {
    const { setCookie, data } = await people[name]('POST', path, body);
    ids[name] = data.id;
    return setCookie.split(';')[0];
  };
  const cookies = { admin: await join('admin', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' }) };
  for (const name of ['customer', 'stranger']) cookies[name] = await join(name, '/auth/signup', { ...person, email: `${name}@example.com`, role: 'customer' });
  for (const name of ['agent', 'other']) {
    cookies[name] = await join(name, '/auth/signup', { ...person, name: 'Imran Khan', email: `${name}@example.com`, role: 'agent', vehicle: 'Scooter' });
    await admin('PATCH', `/admin/agents/${ids[name]}`, { status: 'active' });
  }
  await agent('PUT', '/agent/online', { online: true });
  const addressId = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
  const restaurantId = (await customer('GET', '/restaurants?q=forno')).data[0].id;
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, { ...person, email: 'kitchen@example.com' });
  cookies.kitchen = await join('kitchen', '/auth/login', { email: 'kitchen@example.com', password: 'password1' });
  const { menu } = (await customer('GET', `/restaurants/${restaurantId}`)).data;
  cart = { restaurantId, items: [{ id: menu[0].id, quantity: 1 }], addressId, total: 349, paymentMethod: 'cod' };
  await Promise.all(Object.entries(cookies).map(([name, cookie]) => new Promise((resolve) => {
    const socket = io(`http://127.0.0.1:${server.address().port}`, { extraHeaders: { cookie }, reconnection: false });
    sockets.push(socket);
    socket.on('notify', (note) => heard[name].push(note));
    socket.once('connect', resolve);
  })));
});
after(() => sockets.forEach((socket) => socket.close()));
beforeEach(async () => {
  await pool.query('DELETE FROM orders');
  for (const name of Object.keys(people)) heard[name] = [];
});

/** What each person has been told since the last call, as titles. */
async function told() {
  await sendNotifications();
  await new Promise((resolve) => setTimeout(resolve, 60));
  const result = {};
  for (const [name, notes] of Object.entries(heard)) {
    if (notes.length) result[name] = notes.map((note) => note.title);
    heard[name] = [];
  }
  return result;
}
const place = async () => (await customer('POST', '/orders', { ...cart, requestId: randomBytes(16).toString('hex') })).data.id;
async function accepted() {
  const id = await place();
  await kitchen('POST', `/kitchen/orders/${id}/accept`, { minutes: 20 });
  assert.equal((await agent('POST', `/agent/orders/${id}/accept`)).status, 204);
  await told();
  return id;
}

test('each step tells only the people it concerns, once', async () => {
  const id = await place();
  assert.deepEqual(await told(), { kitchen: [`New order #${id}`] });
  assert.deepEqual(await told(), {});
  await kitchen('POST', `/kitchen/orders/${id}/accept`, { minutes: 20 });
  assert.deepEqual(await told(), { customer: ['Your food is being prepared'], agent: ['New delivery offer'] });
  await agent('POST', `/agent/orders/${id}/accept`);
  await kitchen('POST', `/kitchen/orders/${id}/ready`);
  assert.deepEqual(await told(), { agent: ['The food is ready to pick up'] });
  await agent('POST', `/agent/orders/${id}/pickup`);
  assert.deepEqual(await told(), { customer: ['Your order is on the way'] });
});

test('cancelling tells the others, not the person who did it', async () => {
  const first = await place();
  await told();
  await customer('POST', `/orders/${first}/cancel`);
  assert.deepEqual(await told(), { kitchen: [`Order #${first} was cancelled`] });
  const second = await place();
  await told();
  await kitchen('POST', `/kitchen/orders/${second}/reject`, { reason: 'A dish has run out' });
  assert.deepEqual(await told(), { customer: ['Your order was cancelled'] });
  const third = await accepted();
  await admin('POST', `/admin/orders/${third}/cancel`, { reason: 'Road closed' });
  assert.deepEqual(await told(), { customer: ['Your order was cancelled'], kitchen: [`Order #${third} was cancelled`], agent: ['Your delivery was cancelled'] });
});

test('admins are told about orders for a restaurant without a login', async () => {
  await pool.query('UPDATE restaurants SET owner_id = NULL WHERE id = $1', [cart.restaurantId]);
  const id = await place();
  assert.deepEqual(await told(), { admin: [`New order #${id}`] });
  await pool.query('UPDATE restaurants SET owner_id = $1 WHERE id = $2', [ids.kitchen, cart.restaurantId]);
});

test('a customer and their agent can chat, and nobody else can', async () => {
  const waiting = await place();
  assert.equal((await customer('POST', `/chat/${waiting}`, { text: 'Hello' })).status, 404, 'no agent yet');
  await pool.query('DELETE FROM orders');
  const id = await accepted();
  const path = `/chat/${id}`;
  assert.equal((await browser()('GET', path)).status, 401);
  for (const call of [stranger, other, admin, kitchen]) {
    assert.equal((await call('GET', path)).status, 404);
    assert.equal((await call('POST', path, { text: 'Hi' })).status, 404);
  }
  for (const text of ['', '   ', 5, undefined, 'x'.repeat(501)]) assert.equal((await customer('POST', path, { text })).status, 400);

  assert.equal((await customer('POST', path, { text: 'Gate 2 please' })).status, 204);
  assert.deepEqual(await told(), { agent: ['Riya'] });
  assert.equal((await agent('GET', '/agent')).data.delivery.unread, 1);
  assert.equal((await customer('GET', `/orders/${id}`)).data.unread, 0, 'own messages are not unread');
  assert.deepEqual((await agent('GET', path)).data.map((m) => [m.text, m.mine]), [['Gate 2 please', false]]);
  assert.equal((await agent('GET', '/agent')).data.delivery.unread, 0);
  await agent('POST', path, { text: 'On my way' });
  assert.deepEqual(await told(), { customer: ['Imran'] });
  assert.deepEqual((await customer('GET', path)).data.map((m) => [m.text, m.mine]), [['Gate 2 please', true], ['On my way', false]]);

  // A replacement starts a new chat, and the first agent loses access.
  await pool.query('UPDATE orders SET agent_id = $1 WHERE id = $2', [ids.other, id]);
  assert.equal((await agent('GET', path)).status, 404);
  assert.deepEqual((await other('GET', path)).data, []);
  await pool.query("UPDATE orders SET status = 'delivered' WHERE id = $1", [id]);
  assert.equal((await customer('GET', path)).status, 404, 'closed after delivery');
});

test('sending too many messages is stopped', async () => {
  const id = await accepted();
  const results = [];
  for (let i = 0; i < 31; i++) results.push((await agent('POST', `/chat/${id}`, { text: `${i}` })).status);
  assert.equal(results.at(-1), 429);
});
