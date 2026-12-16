import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { io } from 'socket.io-client';
import { browser, pool, server } from './test-app.js';
import { describeStep } from './routing.js';
import { planRoute } from './tracking.js';

const admin = browser(), customer = browser(), stranger = browser(), imran = browser(), sunita = browser();
const person = { name: 'Test Person', phone: '9876543210', password: 'password1' };
const cookies = {};
const sockets = [];
let cart, sunitaId;
const here = { lat: 20.3, lng: 85.83 };

before(async () => {
  const cookieOf = (res) => res.setCookie.split(';')[0];
  cookies.admin = cookieOf(await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' }));
  for (const [name, call, role] of [['customer', customer, 'customer'], ['stranger', stranger, 'customer'], ['imran', imran, 'agent'], ['sunita', sunita, 'agent']]) {
    const res = await call('POST', '/auth/signup', { ...person, email: `${name}@example.com`, role, vehicle: 'Scooter' });
    cookies[name] = cookieOf(res);
    if (role !== 'agent') continue;
    if (name === 'sunita') sunitaId = res.data.id;
    await admin('PATCH', `/admin/agents/${res.data.id}`, { status: 'active' });
    await call('PUT', '/agent/online', { online: true });
  }
  const address = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.355, lng: 85.82 })).data;
  const [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  const { menu } = (await customer('GET', `/restaurants/${restaurantId}`)).data;
  cart = { restaurantId, items: [{ id: menu[0].id, quantity: 1 }], addressId: address.id, total: 379, paymentMethod: 'cod' };
});
after(() => sockets.forEach((socket) => socket.close()));

async function accepted() {
  const { data: { id } } = await customer('POST', '/orders', { ...cart, requestId: randomBytes(16).toString('hex') });
  for (const status of ['confirmed', 'preparing', 'ready']) await admin('POST', `/admin/orders/${id}/status`, { status });
  assert.equal((await imran('POST', `/agent/orders/${id}/accept`)).status, 204);
  return id;
}
const share = async (call, id, body = here) => (await call('PUT', `/agent/orders/${id}/location`, body)).status;
const trackingOf = async (id) => (await customer('GET', `/orders/${id}`)).data.tracking;
const saved = async (id) => (await pool.query('SELECT agent_lat, agent_seen_at FROM orders WHERE id = $1', [id])).rows[0];
const finish = (id) => admin('POST', `/admin/orders/${id}/cancel`, { reason: 'Test finished' });

test('the customer, agent and admin can follow a delivery, and others cannot', async () => {
  const id = await accepted();
  assert.equal((await trackingOf(id)).agent, null);
  assert.equal(await share(imran, id), 204);
  const tracking = await trackingOf(id);
  assert.deepEqual([tracking.agent.lat, tracking.agent.lng, tracking.restaurant.name], [20.3, 85.83, 'Forno Rosso']);
  assert.equal((await admin('GET', `/admin/orders/${id}/tracking`)).data.agent.lat, 20.3);
  assert.equal((await imran('GET', '/agent')).data.delivery.tracking.home.lat, 20.355);
  for (const call of [stranger, customer, imran]) assert.equal((await call('GET', `/admin/orders/${id}/tracking`)).status, 403);
  assert.equal((await stranger('GET', `/orders/${id}`)).status, 404);
  assert.equal(await share(sunita, id), 409, 'another agent');
  assert.equal(await share(customer, id), 403);
  for (const bad of [{}, { lat: '20.3', lng: 85.83 }, { lat: 0, lng: 0 }]) assert.equal(await share(imran, id, bad), 400);
  await finish(id);
});

test('a position goes live only to the customer and admins', async () => {
  const id = await accepted();
  const received = [];
  for (const name of ['customer', 'admin', 'stranger', 'sunita']) {
    const socket = io(`http://127.0.0.1:${server.address().port}`, { extraHeaders: { cookie: cookies[name] }, reconnection: false });
    sockets.push(socket);
    await new Promise((resolve, reject) => socket.once('connect', resolve).once('connect_error', reject));
    socket.on('location', (data) => received.push([name, data.orderId, data.lat]));
  }
  await share(imran, id);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.deepEqual(received.sort(), [['admin', id, 20.3], ['customer', id, 20.3]]);
  await finish(id);
});

test('the position is erased when the delivery ends or goes to another agent', async () => {
  const empty = { agent_lat: null, agent_seen_at: null };
  const delivered = await accepted();
  await share(imran, delivered);
  await imran('POST', `/agent/orders/${delivered}/pickup`);
  const { delivery_code: code } = (await customer('GET', `/orders/${delivered}`)).data;
  assert.equal((await imran('POST', `/agent/orders/${delivered}/deliver`, { code })).status, 204);
  assert.deepEqual(await saved(delivered), empty);
  assert.equal(await trackingOf(delivered), null);
  assert.equal(await share(imran, delivered), 409);

  const moved = await accepted();
  await share(imran, moved);
  await admin('POST', `/admin/orders/${moved}/offer`, { agentId: sunitaId });
  assert.deepEqual(await saved(moved), empty);
  assert.equal(await share(imran, moved), 409);

  await finish(moved);
  const cancelled = await accepted();
  await share(imran, cancelled);
  await finish(cancelled);
  assert.deepEqual(await saved(cancelled), empty);
});

test('a route is saved once from rounded pins, and a broken service is harmless', async () => {
  const requests = [];
  let reply = '{"routes":[]}';
  const service = createServer((req, res) => { requests.push(req.url); res.end(reply); });
  await new Promise((resolve) => service.listen(0, '127.0.0.1', resolve));
  const id = await accepted();
  assert.equal((await trackingOf(id)).route, null);
  await pool.query('UPDATE orders SET lat = 20.3551234 WHERE id = $1', [id]);
  process.env.ROUTING_URL = `http://127.0.0.1:${service.address().port}`;
  try {
    for (const broken of ['{"routes":[]}', 'not json', '{"routes":[{"geometry":{"coordinates":[["x","y"],[1,2]]}}]}']) {
      reply = broken;
      await planRoute(id);
      assert.equal((await trackingOf(id)).route, null, broken);
    }
    reply = '{"routes":[{"geometry":{"coordinates":[[85.846181,20.290449],[85.82,20.355]]}}]}';
    await planRoute(id);
    await planRoute(id);
  } finally {
    process.env.ROUTING_URL = '';
    service.close();
  }
  assert.deepEqual((await trackingOf(id)).route, [[20.29045, 85.84618], [20.355, 85.82]]);
  assert.equal(requests.length, 4, 'not asked again once saved');
  assert.match(requests[0], /driving\/85\.8462,20\.2903;85\.82,20\.3551\?/);
  await finish(id);
});

test('instructions are written in plain words', () => {
  const say = (type, modifier, name, exit) => describeStep({ maneuver: { type, modifier, exit }, name }, 'Arrive at Forno Rosso');
  assert.equal(say('depart', 'left', 'Jan Path'), 'Start on Jan Path');
  assert.equal(say('turn', 'left', 'Jan Path'), 'Turn left onto Jan Path');
  assert.equal(say('turn', 'slight right', ''), 'Keep right');
  assert.equal(say('end of road', 'right', ''), 'Turn right');
  assert.equal(say('continue', 'uturn', 'Jan Path'), 'Make a U-turn onto Jan Path');
  assert.equal(say('new name', 'slight left', 'NH 16'), 'Continue onto NH 16');
  assert.equal(say('roundabout', 'right', 'NH 16', 2), 'At the roundabout, take exit 2 onto NH 16');
  assert.equal(say('something new', undefined, ''), 'Continue');
  assert.equal(say('arrive', 'left', ''), 'Arrive at Forno Rosso');
});

test('directions lead to the restaurant, then to the customer', async () => {
  const requests = [];
  // A road of three points with a turn in the middle, between whichever places were asked for.
  const service = createServer((req, res) => {
    requests.push(req.url);
    const [from, to] = req.url.match(/driving\/([^?]+)/)[1].split(';').map((p) => p.split(',').map(Number));
    const middle = [from[0], to[1]];
    const step = (type, modifier, name, coordinates) => ({ maneuver: { type, modifier }, name, geometry: { coordinates } });
    res.end(JSON.stringify({ routes: [{
      geometry: { coordinates: [from, middle, to] },
      legs: [{ steps: [step('depart', 'left', 'Jan Path', [from, middle]), step('turn', 'right', '', [middle, to]), step('arrive', 'left', '', [to, to])] }],
    }] }));
  });
  await new Promise((resolve) => service.listen(0, '127.0.0.1', resolve));
  const id = await accepted();
  await pool.query('UPDATE users SET lat = NULL, lng = NULL');
  const ask = (call = imran) => call('GET', `/agent/orders/${id}/directions`);
  try {
    assert.equal((await ask()).status, 409, 'no position yet');
    await share(imran, id);
    assert.equal((await ask()).status, 503, 'routing is turned off');
    process.env.ROUTING_URL = `http://127.0.0.1:${service.address().port}`;
    const { data } = await ask();
    assert.deepEqual(data.steps, [{ text: 'Start on Jan Path', at: 0 }, { text: 'Turn right', at: 1 }, { text: 'Arrive at Forno Rosso', at: 2 }]);
    assert.deepEqual(data.points[0], [20.3, 85.83]);
    await ask();
    assert.equal(requests.length, 1, 'the same trip is not asked for twice');
    assert.equal((await ask(sunita)).status, 404);
    assert.equal((await ask(customer)).status, 403);
    await imran('POST', `/agent/orders/${id}/pickup`);
    assert.equal((await ask()).data.steps.at(-1).text, 'Arrive at the delivery address');
    assert.match(requests[1], /driving\/85\.83,20\.3;85\.82,20\.355\?/);
    await finish(id);
    assert.equal((await ask()).status, 404);
  } finally {
    process.env.ROUTING_URL = '';
    service.close();
  }
});
