import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import { io } from 'socket.io-client';
import { browser, pool, server } from './test-app.js';

const admin = browser();
const customer = browser();
const stranger = browser();
const agent = browser();
const person = { name: 'Riya Das', phone: '9876543210', password: 'password1' };
const cookies = {};
const sockets = [];
let cart, agentId, restaurantId;

before(async () => {
  const cookieOf = (res) => res.setCookie.split(';')[0];
  cookies.admin = cookieOf(await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' }));
  cookies.customer = cookieOf(await customer('POST', '/auth/signup', { ...person, email: 'riya@example.com', role: 'customer' }));
  cookies.stranger = cookieOf(await stranger('POST', '/auth/signup', { ...person, email: 'other@example.com', role: 'customer' }));
  const signup = await agent('POST', '/auth/signup', { ...person, name: 'Imran Khan', email: 'imran@example.com', role: 'agent', vehicle: 'Scooter' });
  cookies.agent = cookieOf(signup);
  agentId = signup.data.id;
  await admin('PATCH', `/admin/agents/${agentId}`, { status: 'active' });
  await agent('PUT', '/agent/online', { online: true });
  const address = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data;
  restaurantId = (await customer('GET', '/restaurants?q=forno')).data[0].id;
  const { menu } = (await customer('GET', `/restaurants/${restaurantId}`)).data;
  cart = { restaurantId, items: [{ id: menu[0].id, quantity: 1 }], addressId: address.id, total: 354 };
});
after(() => sockets.forEach((socket) => socket.close()));

function connect(cookie) {
  const socket = io(`http://127.0.0.1:${server.address().port}`, { extraHeaders: cookie ? { cookie } : {}, reconnection: false });
  sockets.push(socket);
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', reject);
  });
}
const next = (socket, event) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`No "${event}" message`)), 2000);
  socket.once(event, (...args) => { clearTimeout(timer); resolve(args); });
});
const place = async (paymentMethod = 'cod') =>
  (await customer('POST', '/orders', { ...cart, paymentMethod, requestId: randomBytes(16).toString('hex') })).data.id;

async function deliver() {
  const id = await place();
  for (const status of ['confirmed', 'preparing', 'ready']) await admin('POST', `/admin/orders/${id}/status`, { status });
  await agent('POST', `/agent/orders/${id}/accept`);
  await agent('POST', `/agent/orders/${id}/pickup`);
  const code = (await customer('GET', `/orders/${id}`)).data.delivery_code;
  assert.equal((await agent('POST', `/agent/orders/${id}/deliver`, { code })).status, 204);
  return id;
}

test('live updates need a login', async () => {
  await assert.rejects(connect(), /Not logged in/);
  await assert.rejects(connect('tomato_session=fake'), /Not logged in/);
});

test('a change reaches the right people and carries no data', async () => {
  const [a, c, s, g] = await Promise.all(['admin', 'customer', 'stranger', 'agent'].map((who) => connect(cookies[who])));
  let leaked = false;
  s.on('changed', () => { leaked = true; });
  const heard = Promise.all([next(a, 'changed'), next(g, 'changed'), next(c, 'changed')]);
  await place();
  assert.deepEqual(await heard, [[], [], []]);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(leaked, false);
});

test('a customer can cancel only their own order, before it is confirmed', async () => {
  const id = await place('online');
  await customer('POST', `/orders/${id}/payment/confirm`);
  assert.equal((await stranger('POST', `/orders/${id}/cancel`)).status, 404);
  assert.equal((await customer('POST', `/orders/${id}/cancel`)).status, 204);
  const { data } = await customer('GET', `/orders/${id}`);
  assert.deepEqual([data.status, data.payment_status], ['cancelled', 'refunded']);
  const second = await place();
  await admin('POST', `/admin/orders/${second}/status`, { status: 'confirmed' });
  assert.equal((await customer('POST', `/orders/${second}/cancel`)).status, 409);
  await admin('POST', `/admin/orders/${second}/cancel`, { reason: 'Test finished' });
});

test('tracking lists when each stage happened', async () => {
  const id = await deliver();
  const { events } = (await customer('GET', `/orders/${id}`)).data;
  assert.deepEqual(events.map((e) => e.status), ['placed', 'confirmed', 'preparing', 'ready', 'picked_up', 'delivered']);
});

test('a delivered order can be rated once, by its customer', async () => {
  const review = (call, id, body) => call('POST', `/orders/${id}/review`, body).then((r) => r.status);
  const early = await place();
  assert.equal(await review(customer, early, { rating: 5 }), 409);
  const id = await deliver();
  assert.equal(await review(stranger, id, { rating: 1 }), 404);
  for (const bad of [{}, { rating: 0 }, { rating: 6 }, { rating: 4.5 }, { rating: '5' }, { rating: 5, agentRating: 9 }]) {
    assert.equal(await review(customer, id, bad), 400, JSON.stringify(bad));
  }
  assert.equal(await review(customer, id, { rating: 4, agentRating: 5, comment: 'Crisp base' }), 204);
  assert.equal(await review(customer, id, { rating: 1 }), 409);
  assert.equal(await review(customer, await deliver(), { rating: 5 }), 204);

  const { data } = await browser()('GET', `/restaurants/${restaurantId}`);
  assert.deepEqual([data.rating, data.rating_count], [4.5, 2]);
  assert.deepEqual(data.reviews.map((r) => [r.customer, r.comment]), [['Riya', 'Crisp base']]);
  assert.equal((await agent('GET', '/agent')).data.rating, 5);
  assert.equal((await admin('GET', '/admin/agents')).data[0].rating, 5);
});

test('a review can have dish ratings and photos, be answered, and be hidden', async () => {
  const base = `http://127.0.0.1:${server.address().port}`;
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]);
  const upload = (id, who = 'customer', body = png) => fetch(`${base}/api/orders/${id}/photos`, { method: 'POST', headers: { cookie: cookies[who], 'Content-Type': 'image/png' }, body });
  const dish = cart.items[0].id;
  const seen = async () => (await browser()('GET', `/restaurants/${restaurantId}`)).data;
  const early = await place();
  assert.equal((await upload(early)).status, 409, 'not delivered yet');
  await customer('POST', `/orders/${early}/cancel`);
  const id = await deliver();
  assert.equal((await upload(id, 'stranger')).status, 404);
  assert.equal((await upload(id, 'customer', Buffer.from('<svg/>'))).status, 400);
  const { path } = await (await upload(id)).json();
  const { path: path2 } = await (await upload(id)).json();

  const review = (body) => customer('POST', `/orders/${id}/review`, { rating: 5, ...body }).then((r) => r.status);
  for (const bad of [{ photos: ['/images/pizza.jpg'] }, { photos: ['https://example.com/a.png'] }, { photos: [path, path, path, path] }, { photos: 'x' }, { dishes: [{ id: dish, rating: 6 }] }, { dishes: [null] }, { dishes: 'x' }]) {
    assert.equal(await review(bad), 400, JSON.stringify(bad));
  }
  const other = (await seen()).menu[1].id;
  for (const bad of [{ dishPhotos: 'x' }, { photos: [path], dishPhotos: [{ id: dish, photo: path2 }] }, { photos: [path], dishPhotos: [{ id: dish, photo: path }, { id: other, photo: path }] }, { photos: [path], dishPhotos: [{ id: '1', photo: path }] }]) {
    assert.equal(await review(bad), 400, JSON.stringify(bad));
  }
  assert.equal(await review({ photos: [path, path2], dishes: [{ id: dish, rating: 4 }, { id: other, rating: 1 }], dishPhotos: [{ id: dish, photo: path }, { id: other, photo: path2 }] }), 204);
  assert.equal((await upload(id)).status, 409, 'already rated');
  const page = await seen();
  assert.deepEqual([page.menu[0].rating, page.menu[0].rating_count, page.menu[1].rating_count], [null, 1, 0], 'only ordered dishes are rated, and one rating is not shown yet');
  assert.deepEqual([page.reviews[0].id, page.reviews[0].photos, page.reviews[0].comment], [id, [path, path2], '']);
  assert.deepEqual([page.menu[0].customer_photos, page.menu[1].customer_photos], [[path], []], 'a photo goes only with a dish that was ordered');

  const owners = {};
  for (const [name, at] of [['mine', restaurantId], ['theirs', (await seen()).id === 1 ? 2 : 1]]) {
    owners[name] = browser();
    const login = { name: 'Kitchen', phone: '9876543210', password: 'password1', email: `${name}@example.com` };
    assert.equal((await admin('POST', `/admin/restaurants/${at}/login`, login)).status, 201);
    await owners[name]('POST', '/auth/login', login);
  }
  const reply = (who, text) => owners[who]('PUT', `/kitchen/reviews/${id}/reply`, { reply: text }).then((r) => r.status);
  assert.equal(await reply('theirs', 'Hello'), 404);
  assert.equal(await reply('mine', 'x'.repeat(501)), 400);
  const told = next(await connect(cookies.customer), 'notify');
  assert.equal(await reply('mine', 'Thank you!'), 204);
  assert.match((await told)[0].title, /replied to your review/);
  assert.equal((await seen()).reviews[0].reply, 'Thank you!');
  assert.equal((await customer('GET', `/orders/${id}`)).data.review.reply, 'Thank you!');
  assert.equal((await owners.mine('GET', '/kitchen/reviews')).data.length, 3, 'includes ratings without words');

  assert.equal((await customer('PATCH', `/admin/reviews/${id}`, { is_hidden: true })).status, 403);
  assert.equal((await admin('PATCH', `/admin/reviews/${id}`, { is_hidden: true })).status, 204);
  const after = await seen();
  assert.ok(!after.reviews.some((r) => r.id === id));
  assert.equal(after.rating_count, 3, 'the stars still count');
  assert.deepEqual(after.menu[0].customer_photos, [], 'photos of a hidden review are not shown');
  assert.equal(await reply('mine', 'Again'), 404);
  assert.equal((await admin('GET', `/admin/restaurants/${restaurantId}/reviews`)).data.find((r) => r.id === id).is_hidden, true);
});

test('blocking an agent closes their live connection', async () => {
  await pool.query("UPDATE orders SET status = 'cancelled' WHERE status NOT IN ('delivered', 'cancelled')");
  const socket = await connect(cookies.agent);
  const closed = next(socket, 'disconnect');
  assert.equal((await admin('PATCH', `/admin/agents/${agentId}`, { status: 'blocked' })).status, 200);
  assert.equal((await closed)[0], 'io server disconnect');
});
