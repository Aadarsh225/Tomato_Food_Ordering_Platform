import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { notificationsSaved } from './live.js';

const admin = browser(), customer = browser(), owner = browser(), staff = browser(), otherOwner = browser();
let customerId, restaurantId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { name: 'Asha Rao', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  ({ rows: [{ id: customerId }] } = await pool.query("SELECT id FROM users WHERE email = 'asha@example.com'"));
  [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  const [{ id: otherId }] = (await customer('GET', '/restaurants?q=smash')).data;
  const rosa = { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' };
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, rosa);
  await owner('POST', '/auth/login', rosa);
  const cook = { name: 'Cook', email: 'cook@example.com', phone: '9876543212', password: 'password1' };
  await owner('POST', '/kitchen/staff', cook);
  await staff('POST', '/auth/login', cook);
  await admin('POST', `/admin/restaurants/${otherId}/login`, { name: 'Other Owner', email: 'other@example.com', phone: '9876543215', password: 'password1' });
  await otherOwner('POST', '/auth/login', { email: 'other@example.com', password: 'password1' });
});

/** A delivered order from Forno Rosso with one dish, and that dish's ID. */
async function delivered() {
  const { rows: [{ id }] } = await pool.query(
    `INSERT INTO orders (customer_id, restaurant_id, address, area, payment_method, subtotal, delivery_fee, tax, total, delivery_code, request_id, status, delivered_at)
     VALUES ($1, $2, '12 Temple Road', 'Patia', 'cod', 300, 35, 0, 335, '1234', $3, 'delivered', now()) RETURNING id`,
    [customerId, restaurantId, randomBytes(16).toString('hex')],
  );
  const { rows: [item] } = await pool.query("INSERT INTO order_items (order_id, name, price, quantity, is_veg) VALUES ($1, 'Penne Arrabbiata', 300, 1, true) RETURNING id", [id]);
  return { orderId: id, itemId: item.id };
}

test('the restaurant sees complaints about its dishes and answers them for support', async () => {
  const { orderId, itemId } = await delivered();
  assert.equal((await customer('POST', `/support/${orderId}`, { problem: 'wrong', itemIds: [itemId], details: 'This was a different pasta.' })).status, 204);
  const late = await delivered();
  assert.equal((await customer('POST', `/support/${late.orderId}`, { problem: 'late', details: 'It came an hour late.' })).status, 204);

  await notificationsSaved();
  const inbox = (await owner('GET', '/notifications')).data.items;
  assert.deepEqual(inbox.filter((n) => n.url === '/kitchen/complaints').map((n) => n.title), [`A customer reported a problem with order #${orderId}`], 'only the complaint about dishes');

  const list = (await owner('GET', '/kitchen/complaints')).data;
  assert.equal(list.length, 1, 'late deliveries are not the kitchen\'s');
  const [c] = list;
  assert.deepEqual([c.order_id, c.problem, c.customer, c.details, c.dishes.map((d) => d.name), c.answer], [orderId, 'wrong', 'Asha', 'This was a different pasta.', ['Penne Arrabbiata'], null]);
  assert.ok(!JSON.stringify(c).includes('9876543210') && !JSON.stringify(c).includes('Temple'), 'no phone or address');

  assert.equal((await staff('GET', '/kitchen/complaints')).status, 403, 'only the owner');
  assert.equal((await otherOwner('POST', `/kitchen/complaints/${c.id}/answer`, { answer: 'Not ours', disputes: true })).status, 404);
  assert.equal((await owner('POST', `/kitchen/complaints/${c.id}/answer`, { answer: 'x', disputes: true })).status, 400);
  assert.equal((await owner('POST', `/kitchen/complaints/${c.id}/answer`, { answer: 'We checked the ticket', disputes: 'yes' })).status, 400);
  const answer = 'The ticket shows penne, and the photo matches our penne.';
  assert.equal((await owner('POST', `/kitchen/complaints/${c.id}/answer`, { answer, disputes: true })).status, 204);

  const request = (await admin('GET', '/admin/support')).data.find((s) => s.order_id === orderId);
  assert.deepEqual([request.kitchen_answer, request.kitchen_disputes, Boolean(request.kitchen_answered_at)], [answer, true, true]);
  assert.ok((await admin('GET', '/notifications')).data.items.some((n) => n.title === `Forno Rosso disagrees with the complaint about order #${orderId}`));
  assert.ok(!JSON.stringify((await customer('GET', `/support/${orderId}`)).data).includes(answer), 'the customer is not shown it');

  assert.equal((await admin('POST', `/admin/support/${request.id}/close`)).status, 204);
  assert.equal((await owner('POST', `/kitchen/complaints/${c.id}/answer`, { answer: 'Changed my mind', disputes: false })).status, 409, 'closed');
  assert.equal((await owner('GET', '/kitchen/complaints')).data[0].is_open, false);
});
