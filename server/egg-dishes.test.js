import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), owner = browser(), customer = browser();
let restaurantId, egg;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  const rosa = { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' };
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, rosa);
  await owner('POST', '/auth/login', rosa);
});

const dish = { category: 'Mains', name: 'Egg Carbonara', description: '', price: 299, is_veg: false, is_egg: true, is_bestseller: false, is_available: true };

test('an owner marks a dish as egg, which is neither veg nor non-veg', async () => {
  const both = await owner('POST', '/kitchen/items', { ...dish, is_veg: true });
  assert.equal(both.status, 400);
  assert.match(both.data.error, /egg is not veg/);
  const res = await owner('POST', '/kitchen/items', dish);
  assert.equal(res.status, 201, JSON.stringify(res.data));
  egg = (await customer('GET', `/restaurants/${restaurantId}`)).data.menu.find((d) => d.name === 'Egg Carbonara');
  assert.deepEqual([egg.is_veg, egg.is_egg], [false, true]);
});

test('veg mode hides egg dishes unless the customer says egg is fine', async () => {
  const names = async (veg) => (await customer('GET', `/restaurants/dishes?q=carbonara&veg=${veg}`)).data.map?.((d) => d.name) ?? [];
  assert.ok(!(await names('1')).includes('Egg Carbonara'));
  assert.ok((await names('egg')).includes('Egg Carbonara'));
});

test('the bill carries the egg mark, and a CSV can say egg', async () => {
  const bill = (await customer('POST', '/orders/quote', { restaurantId, items: [{ id: egg.id, quantity: 1 }] })).data;
  assert.equal(bill.lines?.[0]?.is_egg, true, JSON.stringify(bill).slice(0, 300));
  const csv = 'name,price,section,veg\nEgg Bhurji,149,Mains,egg';
  assert.equal((await owner('POST', '/kitchen/menu/import', { csv, save: true })).data.added, 1);
  const bhurji = (await customer('GET', `/restaurants/${restaurantId}`)).data.menu.find((d) => d.name === 'Egg Bhurji');
  assert.deepEqual([bhurji.is_veg, bhurji.is_egg], [false, true]);
});

test('a pure veg restaurant cannot add an egg dish', async () => {
  await pool.query('UPDATE restaurants SET pure_veg = TRUE WHERE id <> $1', [restaurantId]);
  const [{ id: other }] = (await pool.query('SELECT id FROM restaurants WHERE id <> $1 LIMIT 1', [restaurantId])).rows;
  const res = await admin('POST', `/admin/restaurants/${other}/items`, { ...dish, name: 'Egg Curry' });
  assert.equal(res.status, 400);
});
