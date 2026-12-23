import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool, server } from './test-app.js';

const admin = browser(), visitor = browser(), customer = browser();
const owner = { name: 'Meera Pillai', email: 'meera@example.com', phone: '9876543211', password: 'password1' };
let restaurant;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { name: 'Riya Das', email: 'riya@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]);
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/partners/photo`, { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: png });
  assert.equal(res.status, 201, 'visitors can upload a photo');
  restaurant = {
    name: 'Coastal Curry House', cuisines: 'Seafood, Odia', area: 'Patia', image: (await res.json()).path, eta_minutes: 35, cost_for_two: 600,
    pure_veg: false, lat: 20.35, lng: 85.82, opens_at: '11:00', closes_at: '23:00', packaging_fee: 10,
  };
});

const apply = (extra = {}, ownerExtra = {}) => visitor('POST', '/partners/apply', { ...restaurant, ...extra, owner: { ...owner, ...ownerExtra } });

test('an owner applies, the admin approves, and the owner logs in to a closed restaurant', async () => {
  for (const [extra, ownerExtra, why] of [[{ name: 'X' }, {}, 'short name'], [{ image: 'http://evil.example/a.jpg' }, {}, 'outside photo'],
    [{ lat: 40, lng: 70 }, {}, 'outside the city'], [{}, { phone: '12345' }, 'bad phone'], [{}, { password: 'short' }, 'weak password']]) {
    assert.equal((await apply(extra, ownerExtra)).status, 400, why);
  }
  assert.equal((await apply({ name: 'Forno Rosso' })).status, 409, 'restaurant name taken');
  assert.equal((await apply({}, { email: 'riya@example.com' })).status, 409, 'email has an account');

  const { status, data: { id } } = await apply();
  assert.equal(status, 201);
  assert.equal((await apply({ name: 'Another Name' })).status, 409, 'one pending application per email');
  assert.equal((await customer('GET', '/admin/applications')).status, 403);
  assert.equal((await visitor('POST', '/auth/login', owner)).status, 401, 'no login before approval');

  const [listed] = (await admin('GET', '/admin/applications')).data;
  assert.deepEqual([listed.name, listed.owner_name, listed.status, listed.is_open, listed.password_hash], ['Coastal Curry House', 'Meera Pillai', 'pending', false, undefined]);

  const approved = await admin('POST', `/admin/applications/${id}/approve`);
  assert.equal(approved.status, 200);
  assert.equal((await admin('POST', `/admin/applications/${id}/approve`)).status, 409, 'answered once');
  const { rows: [hash] } = await pool.query('SELECT password_hash FROM restaurant_applications WHERE id = $1', [id]);
  assert.equal(hash.password_hash, '', 'the password is not kept once answered');

  const kitchen = browser();
  assert.equal((await kitchen('POST', '/auth/login', owner)).data.role, 'restaurant');
  const { restaurant: mine } = (await kitchen('GET', '/kitchen')).data;
  assert.deepEqual([mine.id, mine.name, mine.is_open, mine.opens_at], [approved.data.restaurant_id, 'Coastal Curry House', false, '11:00']);
});

test('a rejected owner can apply again', async () => {
  const { data: { id } } = await apply({ name: 'Second Try Kitchen' }, { email: 'second@example.com' });
  assert.equal((await admin('POST', `/admin/applications/${id}/reject`, { reason: 'x' })).status, 400);
  assert.equal((await admin('POST', `/admin/applications/${id}/reject`, { reason: 'We need a clearer photo of the kitchen.' })).status, 204);
  assert.equal((await admin('POST', `/admin/applications/${id}/approve`)).status, 409);
  assert.equal((await admin('GET', '/admin/applications')).data.find((a) => a.id === id).reject_reason, 'We need a clearer photo of the kitchen.');
  assert.equal((await apply({ name: 'Second Try Kitchen' }, { email: 'second@example.com' })).status, 201);
});

test('the payout statement covers 8 weeks and takes the commission from food sales only', async () => {
  const kitchen = browser();
  await kitchen('POST', '/auth/login', owner);
  const { rows: [{ id: restaurantId }] } = await pool.query("SELECT id FROM restaurants WHERE name = 'Coastal Curry House'");
  const { rows: [{ id: customerId }] } = await pool.query("SELECT id FROM users WHERE email = 'riya@example.com'");
  const order = (subtotal, extra = '') => pool.query(
    `INSERT INTO orders (customer_id, restaurant_id, address, area, payment_method, subtotal, delivery_fee, tax, total, delivery_code, request_id, status, delivered_at, fees${extra ? ', discount, rescued_from' : ''})
     VALUES ($1, $2, 'x', 'Patia', 'cod', $3, 35, 0, $3, '1234', $4, 'delivered', now(), '[{"name": "Packaging", "amount": 10}, {"name": "Platform fee", "amount": 5}]'${extra})`,
    [customerId, restaurantId, subtotal, randomBytes(16).toString('hex')],
  );
  await order(500);
  await order(300);
  const { rows: [{ id: rescued }] } = await pool.query('SELECT id FROM orders WHERE restaurant_id = $1 LIMIT 1', [restaurantId]);
  await order(400, `, 200, ${rescued}`);
  await pool.query("UPDATE orders SET status = 'cancelled' WHERE subtotal = 300 AND restaurant_id = $1", [restaurantId]);

  const { percent, weeks } = (await kitchen('GET', '/kitchen/payouts')).data;
  assert.equal(percent, 20);
  assert.equal(weeks.length, 8);
  assert.deepEqual(weeks[0], { week: weeks[0].week, orders: 2, sales: 700, packaging: 20, dining: 0, commission: 140, sponsored: 0, payout: 580, paid: null });
  assert.ok(weeks.slice(1).every((w) => w.orders === 0 && w.payout === 0));
  assert.equal((await customer('GET', '/kitchen/payouts')).status, 403);
});
