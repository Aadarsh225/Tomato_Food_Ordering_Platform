import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const host = browser(), friend = browser(), stranger = browser(), agent = browser();
let restaurantId, dishes, addressId, placed;
const person = (name) => ({ name, email: `${name.toLowerCase()}@example.com`, phone: '9876543210', password: 'password1', role: 'customer' });

before(async () => {
  for (const [who, name] of [[host, 'Riya'], [friend, 'Kabir'], [stranger, 'Mira']]) await who('POST', '/auth/signup', person(name));
  await agent('POST', '/auth/signup', { ...person('Imran'), role: 'agent', vehicle: 'Scooter' });
  [{ id: restaurantId }] = (await host('GET', '/restaurants?q=forno')).data;
  dishes = (await host('GET', `/restaurants/${restaurantId}`)).data.menu.filter((d) => !d.sizes?.length);
  addressId = (await host('POST', '/addresses', { label: 'Home', line: '1 Main Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
});

test('friends add their dishes, the host closes the group and orders them all, and everyone sees who ordered what', async () => {
  assert.equal((await agent('POST', '/groups', { restaurantId })).status, 403, 'customers only');
  const { status, data: { token } } = await host('POST', '/groups', { restaurantId });
  assert.equal(status, 201);
  const url = `/groups/${token}`;
  assert.equal((await host('PUT', `${url}/items`, { items: [{ id: dishes[0].id, quantity: 2 }] })).status, 204);
  assert.equal((await friend('PUT', `${url}/items`, { items: [{ id: dishes[1].id, quantity: 1 }, { id: dishes[0].id, quantity: 1 }] })).status, 204);
  assert.equal((await friend('PUT', `${url}/items`, { items: [{ id: 'x', quantity: 1 }] })).status, 400);

  const seen = (await friend('GET', url)).data;
  assert.equal(seen.isHost, false);
  assert.deepEqual(seen.people.map((p) => [p.name, p.isMe, p.subtotal]), [
    ['Riya', false, dishes[0].price * 2], ['Kabir', true, dishes[1].price + dishes[0].price],
  ]);
  assert.equal(seen.people[1].lines[0].name, dishes[1].name, 'names come from the menu');

  assert.equal((await friend('PUT', `${url}/locked`, { locked: true })).status, 403, 'only the host');
  assert.equal((await host('PUT', `${url}/locked`, { locked: true })).status, 204);
  assert.equal((await stranger('PUT', `${url}/items`, { items: [{ id: dishes[0].id, quantity: 1 }] })).status, 409, 'closed');

  // The host's checkout sends everyone's dishes as one cart, with the same dish added together.
  const cart = { restaurantId, addressId, items: [{ id: dishes[0].id, quantity: 3 }, { id: dishes[1].id, quantity: 1 }] };
  const { total } = (await host('POST', '/orders/quote', cart)).data;
  const order = (await host('POST', '/orders', { ...cart, total, paymentMethod: 'cod', groupToken: token, requestId: randomBytes(16).toString('hex') })).data;
  placed = { url, id: order.id, total };
  const after = (await host('GET', url)).data;
  assert.deepEqual([after.ordered, after.orderId], [true, order.id]);
  assert.equal((await friend('GET', url)).data.orderId, undefined, 'only the host sees the order itself');
  assert.equal((await host('PUT', `${url}/locked`, { locked: false })).status, 409);
  assert.equal((await friend('PUT', `${url}/items`, { items: [] })).status, 409, 'placed');

  let note;
  for (let i = 0; i < 50 && !note; i++) {
    [note] = (await pool.query("SELECT n.title FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.name = 'Kabir'")).rows;
    if (!note) await new Promise((done) => setTimeout(done, 20));
  }
  assert.equal(note?.title, 'Your group order is placed');
});

test('someone else\'s group link does not take over the order, a person can leave, and old links end', async () => {
  const { data: { token } } = await host('POST', '/groups', { restaurantId });
  await friend('PUT', `/groups/${token}/items`, { items: [{ id: dishes[0].id, quantity: 1 }] });
  assert.equal((await friend('PUT', `/groups/${token}/items`, { items: [] })).status, 204);
  assert.deepEqual((await host('GET', `/groups/${token}`)).data.people.find((p) => p.name === 'Kabir').lines, []);

  const cart = { restaurantId, addressId: (await stranger('POST', '/addresses', { label: 'Home', line: '2 Main Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id, items: [{ id: dishes[0].id, quantity: 1 }] };
  const { total } = (await stranger('POST', '/orders/quote', cart)).data;
  assert.equal((await stranger('POST', '/orders', { ...cart, total, paymentMethod: 'cod', groupToken: token, requestId: randomBytes(16).toString('hex') })).status, 201);
  assert.equal((await host('GET', `/groups/${token}`)).data.ordered, false);

  await pool.query("UPDATE group_orders SET created_at = now() - interval '25 hours' WHERE token = $1", [token]);
  assert.equal((await friend('GET', `/groups/${token}`)).status, 404);
  assert.equal((await friend('GET', '/groups/nonsense')).status, 404);
});

test('after delivery, a friend pays their share of the bill to the host from their wallet, once', async () => {
  const { url, id, total } = placed;
  const seen = (await friend('GET', url)).data;
  const [riya, kabir] = seen.people;
  // Kabir's share of everything paid follows what his dishes cost.
  assert.equal(kabir.share, Math.round((total * kabir.subtotal) / (riya.subtotal + kabir.subtotal)));
  assert.deepEqual([riya.share, riya.paid, kabir.paid, seen.delivered], [null, true, false, false]);
  assert.equal((await friend('POST', `${url}/pay`)).status, 409, 'not delivered yet');

  await pool.query("UPDATE orders SET status = 'delivered' WHERE id = $1", [id]);
  const poor = await friend('POST', `${url}/pay`);
  assert.deepEqual([poor.status, poor.data.error], [409, `Your wallet does not have ₹${kabir.share}. Add money to your wallet first.`]);
  await pool.query("INSERT INTO wallet_entries (user_id, amount, kind) SELECT id, 1000, 'added' FROM users WHERE name = 'Kabir'");
  assert.equal((await host('POST', `${url}/pay`)).status, 409, 'the host paid the bill');
  assert.equal((await stranger('POST', `${url}/pay`)).status, 409, 'not in the group');
  assert.equal((await friend('POST', `${url}/pay`)).status, 204);
  assert.equal((await friend('POST', `${url}/pay`)).status, 409, 'only once');

  const { rows } = await pool.query("SELECT u.name, e.amount FROM wallet_entries e JOIN users u ON u.id = e.user_id WHERE e.kind IN ('split', 'split_sent') ORDER BY u.name");
  assert.deepEqual(rows, [{ name: 'Kabir', amount: -kabir.share }, { name: 'Riya', amount: kabir.share }]);
  assert.equal((await host('GET', url)).data.people[1].paid, true);
});
