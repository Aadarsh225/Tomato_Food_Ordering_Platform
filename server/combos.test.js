import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), owner = browser(), staff = browser(), customer = browser();
const rosa = { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' };
let restaurantId, dish, otherDish, comboId, addressId;

const menu = async () => (await customer('GET', `/restaurants/${restaurantId}`)).data.menu;
const cartWith = (id) => ({ restaurantId, items: [{ id, quantity: 1 }], addressId });

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  const [{ id: otherId }] = (await customer('GET', '/restaurants?q=smash')).data;
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, rosa);
  await owner('POST', '/auth/login', rosa);
  await owner('POST', '/kitchen/staff', { name: 'Deepak Cook', email: 'deepak@example.com', phone: '9876543214', password: 'password1' });
  await staff('POST', '/auth/login', { email: 'deepak@example.com', password: 'password1' });
  const dishes = await menu();
  dish = Object.fromEntries(dishes.map((d) => [d.name, d]));
  otherDish = (await customer('GET', `/restaurants/${otherId}`)).data.menu[0];
  addressId = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data.id;
});

test('the owner makes a combo of 2 to 4 of their dishes, for less than they cost apart', async () => {
  const parts = ['Margherita', 'Penne Arrabbiata', 'Mint Lemonade'].map((n) => dish[n]);
  const worth = parts.reduce((sum, d) => sum + d.price, 0);
  const good = { name: 'Lunch Combo', dishIds: parts.map((d) => d.id), price: worth - 78 };
  const bad = [
    { dishIds: [parts[0].id] }, { dishIds: [parts[0].id, parts[0].id] }, { dishIds: [...parts.map((d) => d.id), dish['Four Cheese'].id, dish['Double Pepperoni'].id] },
    { price: worth }, { dishIds: [parts[0].id, otherDish.id] }, { name: 'x' }, { price: 0 },
  ];
  for (const b of bad) assert.equal((await owner('POST', '/kitchen/combos', { ...good, ...b })).status, 400, JSON.stringify(b));
  assert.equal((await staff('POST', '/kitchen/combos', good)).status, 403, 'staff cannot');
  await pool.query('UPDATE menu_items SET daily_stock = 10 WHERE id = $1', [dish['Four Cheese'].id]);
  assert.match((await owner('POST', '/kitchen/combos', { ...good, dishIds: [parts[0].id, dish['Four Cheese'].id] })).data.error, /Four Cheese has a daily stock/);
  await pool.query('UPDATE menu_items SET daily_stock = NULL WHERE id = $1', [dish['Four Cheese'].id]);

  const made = await owner('POST', '/kitchen/combos', good);
  assert.equal(made.status, 201);
  comboId = made.data.id;
  assert.equal((await owner('POST', '/kitchen/combos', { ...good, dishIds: [comboId, parts[0].id] })).status, 400, 'no combos in combos');
  assert.equal((await owner('PUT', `/kitchen/items/${comboId}`, { ...dish.Margherita, name: 'Changed' })).status, 400, 'a combo is not edited as a dish');

  const [first] = await menu();
  assert.deepEqual(
    [first.id, first.category, first.name, first.price, first.combo_worth, first.combo_parts, first.is_veg],
    [comboId, 'Combos', 'Lunch Combo', worth - 78, worth, 'Margherita + Penne Arrabbiata + Mint Lemonade', true],
    'first on the menu, with what it is worth',
  );
  const healthy = parts.every((d) => d.tags.includes('healthy'));
  assert.deepEqual(first.tags, [...new Set(parts.flatMap((d) => d.tags))].filter((t) => healthy || t !== 'healthy').sort(), 'it carries what its dishes contain, for allergy warnings');
  assert.ok(parts.some((d) => d.tags.includes('healthy')) && !first.tags.includes('healthy'), 'but is healthy only if every dish is');

  const meat = await owner('POST', '/kitchen/combos', { name: 'Meat Feast', dishIds: [dish['Double Pepperoni'].id, dish['Mint Lemonade'].id], price: 450 });
  assert.equal((await menu()).find((d) => d.id === meat.data.id).is_veg, false, 'not veg if any dish is not');
});

test('a combo is ordered as one line that names its dishes, and the kitchen sees them', async () => {
  const quote = (await customer('POST', '/orders/quote', cartWith(comboId))).data;
  assert.deepEqual([quote.lines[0].name, quote.lines[0].price], ['Lunch Combo (Margherita + Penne Arrabbiata + Mint Lemonade)', (await menu())[0].price]);
  const { id } = (await customer('POST', '/orders', { ...cartWith(comboId), total: quote.total, paymentMethod: 'cod', requestId: randomBytes(16).toString('hex') })).data;
  const order = (await owner('GET', '/kitchen')).data.orders.find((o) => o.id === id);
  assert.match(JSON.stringify(order.items), /Lunch Combo \(Margherita \+ Penne Arrabbiata \+ Mint Lemonade\)/);
});

test('while any dish in it is sold out, the combo is hidden and cannot be ordered', async () => {
  await staff('PATCH', `/kitchen/items/${dish['Mint Lemonade'].id}`, { is_available: false });
  assert.equal((await menu()).some((d) => d.id === comboId), false);
  assert.deepEqual((await customer('POST', '/orders/quote', cartWith(comboId))).data.unavailable, [0]);
  assert.equal((await customer('GET', '/restaurants/dishes?q=lunch combo')).data.length, 0, 'nor found in dish search');
  assert.equal((await owner('GET', '/kitchen/menu')).data.menu.find((d) => d.id === comboId).parts_ready, false, 'the owner still sees it, marked not ready');

  await staff('PATCH', `/kitchen/items/${dish['Mint Lemonade'].id}`, { is_available: true });
  assert.equal((await menu())[0].id, comboId);
  assert.equal((await customer('GET', '/restaurants/dishes?q=lunch combo')).data[0].id, comboId);

  assert.equal((await owner('DELETE', `/kitchen/items/${comboId}`)).status, 204);
  assert.equal((await menu()).some((d) => d.id === comboId), false);
});
