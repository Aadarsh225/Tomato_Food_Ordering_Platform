import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, beforeEach, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), customer = browser(), kitchen = browser();
const owner = { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' };
let restaurantId, menu, addressId, otherDishId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { name: 'Asha', phone: '9876543210', password: 'password1', email: 'c@example.com', role: 'customer' });
  addressId = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
  const { data } = await customer('GET', '/restaurants');
  restaurantId = data.find((r) => r.name.startsWith('Forno')).id;
  menu = (await customer('GET', `/restaurants/${restaurantId}`)).data.menu;
  otherDishId = (await customer('GET', `/restaurants/${data.find((r) => r.id !== restaurantId).id}`)).data.menu[0].id;
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, owner);
  await kitchen('POST', '/auth/login', owner);
});

beforeEach(() => pool.query('UPDATE restaurants SET deal_kind = NULL, deal_amount = NULL, deal_max = NULL, deal_min = 0, deal_dish_id = NULL'));

const setDeal = (body) => kitchen('PUT', '/kitchen/deal', body).then((r) => r.status);
const quote = (items, extra) => customer('POST', '/orders/quote', { restaurantId, items, addressId, ...extra }).then((r) => r.data);
const dealOf = async () => (await customer('GET', '/restaurants')).data.find((r) => r.id === restaurantId).deal;
const plain = menu => menu.filter((d) => !d.sizes.length);

test('a restaurant sets its own deal, and customers see it', async () => {
  for (const [body, why] of [
    [{ kind: 'percent', amount: 80, max: 100 }, 'too much off'],
    [{ kind: 'percent', amount: 20 }, 'no limit'],
    [{ kind: 'flat', amount: 100, min: 150 }, 'minimum under twice the amount'],
    [{ kind: 'free_dish', dishId: otherDishId, min: 299 }, 'another restaurant\'s dish'],
    [{ kind: 'free_dish', min: 299 }, 'no dish'],
    [{ kind: 'bogo' }, 'unknown kind'],
  ]) assert.equal(await setDeal(body), 400, why);
  assert.equal((await customer('PUT', '/kitchen/deal', { kind: 'flat', amount: 50, min: 199 })).status, 403);

  assert.equal(await setDeal({ kind: 'percent', amount: 20, max: 100, min: 299 }), 204);
  assert.equal((await dealOf()).text, '20% off up to ₹100 above ₹299');
  assert.equal((await customer('GET', `/restaurants/${restaurantId}`)).data.deal.text, '20% off up to ₹100 above ₹299');
  assert.equal((await kitchen('GET', '/kitchen/menu')).data.deal.kind, 'percent');
  assert.equal(await setDeal({ kind: 'flat', amount: 75, min: 499 }), 204);
  assert.equal((await dealOf()).text, 'Flat ₹75 off above ₹499');

  const dish = menu[menu.length - 1];
  assert.equal(await setDeal({ kind: 'free_dish', dishId: dish.id, min: 599 }), 204);
  assert.equal((await dealOf()).text, `Free ${dish.name} above ₹599`);
  await pool.query('UPDATE menu_items SET is_available = false WHERE id = $1', [dish.id]);
  assert.equal(await dealOf(), null, 'no deal while the free dish is sold out');
  await pool.query('UPDATE menu_items SET is_available = true WHERE id = $1', [dish.id]);

  assert.equal(await setDeal({ kind: null }), 204);
  assert.equal(await dealOf(), null);
});

test('the deal comes off the bill before coupons and Gold, and off the restaurant\'s payout', async () => {
  const dish = plain(menu)[0];
  const quantity = Math.ceil(300 / dish.price);
  const items = [{ id: dish.id, quantity }];
  const subtotal = dish.price * quantity;
  const before = await quote(items);
  assert.equal(await setDeal({ kind: 'percent', amount: 20, max: 40, min: subtotal + 1 }), 204);
  assert.equal((await quote(items)).deal_discount, 0, 'under the minimum');
  assert.equal(await setDeal({ kind: 'percent', amount: 20, max: 40, min: subtotal }), 204);
  const bill = await quote(items);
  assert.equal(bill.deal_discount, Math.min(Math.floor(subtotal / 5), 40));
  assert.equal(bill.deal_text, '20% off up to ₹40 above ₹' + subtotal);
  assert.equal(bill.subtotal, subtotal);
  assert.ok(bill.total < before.total);

  const { data: { id } } = await customer('POST', '/orders', { restaurantId, items, addressId, total: bill.total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') });
  const order = (await customer('GET', `/orders/${id}`)).data;
  assert.deepEqual([order.deal_discount, order.deal_text], [bill.deal_discount, bill.deal_text]);
  await pool.query("UPDATE orders SET status = 'delivered', delivered_at = now() WHERE id = $1", [id]);
  const week = (await kitchen('GET', '/kitchen/payouts')).data.weeks[0];
  assert.equal(week.sales, subtotal - bill.deal_discount);

  // A coupon works on what is left after the deal.
  const { rows: [coupon] } = await pool.query("INSERT INTO coupons (code, description, percent_off, max_discount, min_order) VALUES ('TEST10', 'Test', 10, 1000, 0) RETURNING *");
  const both = await quote(items, { couponCode: coupon.code });
  assert.equal(both.discount, Math.floor((subtotal - bill.deal_discount) / 10));
});

test('a free dish is free only when it is in the cart and the rest reaches the minimum', async () => {
  const [main, side] = plain(menu).sort((a, b) => b.price - a.price);
  assert.equal(await setDeal({ kind: 'free_dish', dishId: side.id, min: main.price }), 204);
  assert.equal((await quote([{ id: main.id, quantity: 1 }])).deal_discount, 0, 'not in the cart');
  assert.equal((await quote([{ id: side.id, quantity: 3 }])).deal_discount, main.price <= side.price * 2 ? side.price : 0);
  const bill = await quote([{ id: main.id, quantity: 1 }, { id: side.id, quantity: 2 }]);
  assert.equal(bill.deal_discount, side.price, 'one of them is free');
  assert.equal(bill.deal_text, `Free ${side.name} above ₹${main.price}`);
});

test('"complete your meal" suggests popular dishes from other sections, without sizes', async () => {
  const first = plain(menu)[0];
  const { data } = await customer('GET', `/restaurants/${restaurantId}/suggestions?items=${first.id},x,${otherDishId}`);
  assert.ok(data.length > 0 && data.length <= 4);
  assert.ok(data.every((d) => d.category.toLowerCase() !== first.category.toLowerCase() && !d.sizes.length && d.is_available));
  assert.equal((await customer('GET', '/restaurants/abc/suggestions')).status, 404);
});
