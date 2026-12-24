import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const customer = browser(), admin = browser();
let restaurantId, cart;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await customer('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  const menu = (await customer('GET', `/restaurants/${restaurantId}`)).data.menu;
  const margherita = menu.find((d) => d.name === 'Margherita');
  const penne = menu.find((d) => d.name === 'Penne Arrabbiata');
  const address = (await customer('POST', '/addresses', { label: 'Home', line: '12 Temple Road', area: 'Patia', lat: 20.3, lng: 85.84 })).data;
  cart = { restaurantId, addressId: address.id, items: [{ id: margherita.id, quantity: 1, size: margherita.sizes[0]?.name ?? null }, { id: penne.id, quantity: 1 }] };
});

test('a customer saves allergies; only known ones, and only customers', async () => {
  assert.equal((await customer('PUT', '/auth/allergies', { allergies: ['peanuts'] })).status, 400);
  assert.equal((await customer('PUT', '/auth/allergies', { allergies: 'dairy' })).status, 400);
  assert.equal((await admin('PUT', '/auth/allergies', { allergies: [] })).status, 403);
  assert.equal((await customer('PUT', '/auth/allergies', { allergies: ['gluten', 'dairy', 'dairy'] })).status, 204);
  assert.deepEqual((await customer('GET', '/auth/me')).data.allergies, ['dairy', 'gluten']);
  assert.deepEqual((await customer('GET', '/account/data')).data.profile.allergies, ['dairy', 'gluten'], 'in their data download');
});

test('the bill says which dishes contain what, as the menu marks them now', async () => {
  const lines = (await customer('POST', '/orders/quote', cart)).data.lines;
  const { rows } = await pool.query('SELECT id, tags FROM menu_items WHERE id = ANY($1)', [cart.items.map((i) => i.id)]);
  for (const line of lines) assert.deepEqual(line.tags, rows.find((r) => r.id === line.id).tags);
  assert.ok(lines.some((l) => l.tags.includes('dairy')), 'the pizza is marked with dairy');

  await pool.query("UPDATE menu_items SET tags = '{nuts}' WHERE id = $1", [cart.items[1].id]);
  const after = (await customer('POST', '/orders/quote', cart)).data.lines.find((l) => l.id === cart.items[1].id);
  assert.deepEqual(after.tags, ['nuts'], 'a change on the menu reaches carts already filled');
});

test('clearing them, or deleting the account, forgets them', async () => {
  assert.equal((await customer('PUT', '/auth/allergies', { allergies: [] })).status, 204);
  assert.equal((await customer('GET', '/auth/me')).data.allergies, undefined);
  await customer('PUT', '/auth/allergies', { allergies: ['nuts'] });
  assert.equal((await customer('POST', '/auth/delete-account', { password: 'password1' })).status, 204);
  const { rows: [u] } = await pool.query("SELECT allergies FROM users WHERE email LIKE 'deleted-%'");
  assert.deepEqual(u.allergies, []);
});
