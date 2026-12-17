import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, beforeEach, test } from 'node:test';
import { browser, pool } from './test-app.js';

const customer = browser(), stranger = browser(), admin = browser();
let cart, dishes;

before(async () => {
  const person = { name: 'Riya Das', phone: '9876543210', password: 'password1', role: 'customer' };
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { ...person, email: 'c@example.com' });
  await stranger('POST', '/auth/signup', { ...person, email: 's@example.com' });
  const addressId = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
  const restaurantId = (await customer('GET', '/restaurants?q=forno')).data[0].id;
  const { menu } = (await customer('GET', `/restaurants/${restaurantId}`)).data;
  cart = { restaurantId, addressId, items: [{ id: menu[0].id, quantity: 1 }, { id: menu[4].id, quantity: 2 }], tip: 20, paymentMethod: 'cod' };
});
beforeEach(async () => {
  await pool.query('DELETE FROM orders');
  await pool.query('DELETE FROM wallet_entries');
});

async function place(status = 'delivered') {
  const { data: { total } } = await customer('POST', '/orders/quote', cart);
  const { data: { id } } = await customer('POST', '/orders', { ...cart, total, requestId: randomBytes(16).toString('hex') });
  await pool.query("UPDATE orders SET status = $2, delivered_at = CASE WHEN $2 = 'delivered' THEN now() END WHERE id = $1", [id, status]);
  dishes = (await customer('GET', `/orders/${id}`)).data.items;
  return id;
}
const ask = (id, body, call = customer) => call('POST', `/support/${id}`, body).then((r) => r.status);
const view = async (id) => (await customer('GET', `/support/${id}`)).data;
const list = async (status = 'open') => (await admin('GET', `/admin/support?status=${status}`)).data;
const act = (id, action, body) => admin('POST', `/admin/support/${id}/${action}`, body).then((r) => r.status);
const balance = async () => (await customer('GET', '/wallet')).data.balance;

test('a complaint goes from the customer to a refund', async () => {
  const id = await place();
  assert.equal(await ask(id, { problem: 'missing', itemIds: [dishes[1].id], details: 'No lemonade in the bag' }), 204);
  assert.equal(await ask(id, { problem: 'late', details: 'Also late' }), 409, 'one open request per order');
  const [request] = await list();
  assert.deepEqual([request.order_id, request.problem, request.item_ids, request.refundable, request.messages[0].text, request.messages[0].mine], [id, 'missing', [dishes[1].id], 557, 'No lemonade in the bag', false]);
  assert.equal((await admin('GET', '/admin/dashboard')).data.open_requests, 1);

  assert.equal(await act(request.id, 'messages', { text: 'Sorry about that.' }), 204);
  assert.equal((await customer('POST', `/support/${id}/messages`, { text: 'Thanks' })).status, 204);
  for (const bad of [0, -5, 1.5, '198', 558]) assert.equal(await act(request.id, 'refund', { amount: bad }), 400, String(bad));
  assert.deepEqual((await Promise.all([act(request.id, 'refund', { amount: 198 }), act(request.id, 'refund', { amount: 198 })])).sort(), [204, 409]);
  assert.equal(await balance(), 198);
  assert.deepEqual((await view(id)).request.messages.map((m) => [m.mine, m.text]), [
    [true, 'No lemonade in the bag'], [false, 'Sorry about that.'], [true, 'Thanks'], [false, 'We have added ₹198 to your Tomato wallet.']]);

  assert.equal(await act(request.id, 'close'), 204);
  assert.equal(await act(request.id, 'close'), 409);
  assert.equal(await act(request.id, 'messages', { text: 'Late' }), 409);
  assert.equal((await customer('POST', `/support/${id}/messages`, { text: 'Late' })).status, 409);
  assert.deepEqual([(await list()).length, (await list('closed'))[0].refunded], [0, 198]);
  // A second request is allowed, a second refund is not.
  assert.equal(await ask(id, { problem: 'quality', itemIds: [dishes[0].id] }), 204);
  assert.equal(await act((await list())[0].id, 'refund', { amount: 10 }), 409);
  assert.equal(await balance(), 198);
});

test('requests are checked', async () => {
  const id = await place();
  for (const bad of [undefined, {}, { problem: 'free food', details: 'please' }, { problem: 'missing', details: 'x' }, { problem: 'missing', itemIds: [999999] }, { problem: 'missing', itemIds: 'x' },
    { problem: 'other' }, { problem: 'other', details: 'x'.repeat(501) }, { problem: 'other', details: 'hello', photos: ['https://example.com/a.png'] }]) {
    assert.equal(await ask(id, bad), 400, JSON.stringify(bad));
  }
  await pool.query("UPDATE orders SET delivered_at = now() - interval '8 days' WHERE id = $1", [id]);
  assert.equal(await ask(id, { problem: 'other', details: 'Hello' }), 409);
  assert.deepEqual((await view(id)).problems, []);
});

test('an order under way can be late but not refunded', async () => {
  const id = await place('preparing');
  assert.deepEqual((await view(id)).problems, ['late', 'other']);
  assert.equal(await ask(id, { problem: 'missing', itemIds: [dishes[0].id] }), 400);
  assert.equal(await ask(id, { problem: 'late', details: 'Over an hour' }), 204);
  assert.equal(await act((await list())[0].id, 'refund', { amount: 10 }), 409);
  assert.equal(await balance(), 0);
});

test('only the customer and admins can see a request', async () => {
  const id = await place();
  await ask(id, { problem: 'late', details: 'Very late' });
  assert.equal((await stranger('GET', `/support/${id}`)).status, 404);
  assert.equal(await ask(id, { problem: 'late', details: 'Not mine' }, stranger), 404);
  assert.equal((await stranger('POST', `/support/${id}/messages`, { text: 'Hi' })).status, 404);
  assert.equal((await stranger('GET', '/admin/support')).status, 403);
  assert.equal((await browser()('GET', `/support/${id}`)).status, 401);
  assert.equal(await act(999999, 'refund', { amount: 5 }), 404);
  assert.equal(await act('x', 'close'), 404);
});
