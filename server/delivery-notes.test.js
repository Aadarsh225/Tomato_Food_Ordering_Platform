import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, server } from './test-app.js';

const admin = browser(), customer = browser(), stranger = browser(), agent = browser();
let cart, addressId, agentCookie;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  const person = { phone: '9876543210', password: 'password1' };
  await customer('POST', '/auth/signup', { ...person, name: 'Riya Das', email: 'riya@example.com', role: 'customer' });
  await stranger('POST', '/auth/signup', { ...person, name: 'Sam', email: 'sam@example.com', role: 'customer' });
  const { data, setCookie } = await agent('POST', '/auth/signup', { ...person, name: 'Imran', email: 'imran@example.com', role: 'agent', vehicle: 'Scooter' });
  agentCookie = setCookie.split(';')[0];
  await admin('PATCH', `/admin/agents/${data.id}`, { status: 'active' });
  await agent('PUT', '/agent/online', { online: true });
  const address = await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84, directions: 'Blue gate opposite the temple' });
  assert.equal(address.data.directions, 'Blue gate opposite the temple');
  addressId = address.data.id;
  const [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  const { menu } = (await customer('GET', `/restaurants/${restaurantId}`)).data;
  cart = { restaurantId, items: [{ id: menu[0].id, quantity: 1 }], addressId, total: 354 };
});

const place = (extra) => customer('POST', '/orders', { ...cart, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex'), ...extra });
const act = async (id, action, body) => (await agent('POST', `/agent/orders/${id}/${action}`, body)).status;
async function readyAndPickedUp(id) {
  for (const status of ['confirmed', 'preparing', 'ready']) await admin('POST', `/admin/orders/${id}/status`, { status });
  assert.equal(await act(id, 'accept'), 204);
  assert.equal(await act(id, 'pickup'), 204);
}

test('directions belong to an address and can be changed by its owner only', async () => {
  assert.equal((await customer('POST', '/addresses', { label: 'Work', line: '4 Office Lane', area: 'Patia', lat: 20.3, lng: 85.84, directions: 'x'.repeat(151) })).status, 400);
  assert.equal((await stranger('PUT', `/addresses/${addressId}/directions`, { directions: 'Mine now' })).status, 404);
  assert.equal((await customer('PUT', `/addresses/${addressId}/directions`, { directions: 'Third floor, blue gate' })).status, 204);
  assert.equal((await customer('GET', '/addresses')).data[0].directions, 'Third floor, blue gate');
});

test('instructions and the person getting the food are checked and saved with the order', async () => {
  for (const [extra, why] of [
    [{ instructions: ['fly'] }, 'unknown'], [{ instructions: ['no_bell', 'no_bell'] }, 'repeated'], [{ instructions: 'door' }, 'not a list'],
    [{ recipient: { name: 'P', phone: '9876543210' } }, 'short name'], [{ recipient: { name: 'Priya', phone: '12345' } }, 'bad phone'],
    [{ instructions: ['door'] }, 'left at the door, but paid in cash'],
  ]) assert.equal((await place(extra)).status, 400, why);

  const { data: { id } } = await place({ instructions: ['no_bell', 'no_call'], recipient: { name: 'Priya Nair', phone: '9123456789' } });
  const order = (await customer('GET', `/orders/${id}`)).data;
  assert.deepEqual([order.instructions, order.directions, order.recipient_name, order.recipient_phone], [['no_bell', 'no_call'], 'Third floor, blue gate', 'Priya Nair', '9123456789']);
  const listed = (await admin('GET', '/admin/orders')).data.orders.find((o) => o.id === id);
  assert.deepEqual([listed.recipient_name, listed.instructions], ['Priya Nair', ['no_bell', 'no_call']]);

  await readyAndPickedUp(id);
  const { delivery } = (await agent('GET', '/agent')).data;
  assert.deepEqual([delivery.recipient_name, delivery.recipient_phone, delivery.directions, delivery.instructions], ['Priya Nair', '9123456789', 'Third floor, blue gate', ['no_bell', 'no_call']]);
  assert.equal(await act(id, 'deliver', {}), 400, 'a cash order still needs the code');
  assert.equal(await act(id, 'deliver', { code: order.delivery_code }), 204);
});

test('a paid order can be left at the door without the code, with a photo the customer and support see', async () => {
  const base = `http://127.0.0.1:${server.address().port}`;
  const photo = (orderId, body) => fetch(`${base}/api/agent/orders/${orderId}/door-photo`, { method: 'POST', headers: { cookie: agentCookie, 'Content-Type': 'image/png' }, body });
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]);
  const { data: { id } } = await place({ paymentMethod: 'online', instructions: ['door'], total: cart.total });
  assert.equal((await customer('POST', `/orders/${id}/payment/confirm`)).status, 204);
  assert.equal((await photo(id, png)).status, 404, 'not before the agent has it');
  await readyAndPickedUp(id);

  assert.equal(await act(id, 'deliver', {}), 400, 'a photo comes first');
  assert.equal((await photo(id, 'not a photo')).status, 400);
  assert.equal((await photo(id, png)).status, 201);
  const saved = await photo(id, png);
  const { path } = await saved.json();
  assert.equal((await customer('GET', `/orders/${id}`)).data.door_photo, null, 'shown once delivered');
  assert.equal(await act(id, 'deliver', {}), 204);
  const order = (await customer('GET', `/orders/${id}`)).data;
  assert.deepEqual([order.status, order.door_photo], ['delivered', path], 'the last photo taken');
  assert.deepEqual(Buffer.from(await (await fetch(base + path)).arrayBuffer()), png);

  assert.equal((await customer('POST', `/support/${id}`, { problem: 'missing', itemIds: [order.items[0].id] })).status, 204);
  const request = (await admin('GET', '/admin/support')).data.find((s) => s.order_id === id);
  assert.equal(request.door_photo, path);
});

test('only food left at the door takes a photo', async () => {
  const base = `http://127.0.0.1:${server.address().port}`;
  const { data: { id } } = await place({});
  await readyAndPickedUp(id);
  const res = await fetch(`${base}/api/agent/orders/${id}/door-photo`, { method: 'POST', headers: { cookie: agentCookie, 'Content-Type': 'image/png' }, body: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) });
  assert.equal(res.status, 409);
  const { delivery_code: code } = (await customer('GET', `/orders/${id}`)).data;
  assert.equal(await act(id, 'deliver', { code }), 204);
});
