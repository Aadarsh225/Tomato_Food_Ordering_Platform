import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browser, pool } from './test-app.js';

const call = browser();
const search = async (q) => (await call('GET', `/restaurants?q=${encodeURIComponent(q)}`)).data;
const names = (list) => list.map((r) => r.name);

test('an empty search lists every restaurant', async () => {
  assert.equal((await search('')).length, 10);
  assert.equal((await search('   ')).length, 10);
});

test('search finds restaurants by name, cuisine and area in any letter case', async () => {
  assert.deepEqual(names(await search('FORNO')), ['Forno Rosso']);
  assert.deepEqual(names(await search('italian')), ['Forno Rosso']);
  assert.deepEqual(names(await search('patia')), ['Dum & Degchi', 'Wok Junction']);
});

test('search finds dishes, and the words need not be next to each other', async () => {
  const [found, ...others] = await search('chicken biryani');
  assert.equal(found.name, 'Dum & Degchi');
  assert.deepEqual(found.matched_dishes, ['Chicken Dum Biryani']);
  assert.equal(others.length, 0);
});

test('search treats special characters as plain text', async () => {
  for (const q of ['%', '_', "'; DROP TABLE users; --"]) assert.deepEqual(await search(q), [], q);
  assert.equal((await call('GET', '/restaurants?q=a&q=b')).status, 200);
});

test('search skips dishes that are sold out', async () => {
  await pool.query("UPDATE menu_items SET is_available = FALSE WHERE name = 'Masala Dosa'");
  assert.deepEqual(await search('masala dosa'), []);
});

test('a restaurant page includes its own menu only', async () => {
  const [{ id }] = await search('forno');
  const { data } = await call('GET', `/restaurants/${id}`);
  assert.equal(data.name, 'Forno Rosso');
  assert.equal(data.menu.length, 5);
  assert.equal(data.menu[0].price, 299);
});

test('unknown restaurants return 404', async () => {
  for (const id of ['99999', 'abc', '99999999999999']) assert.equal((await call('GET', `/restaurants/${id}`)).status, 404);
});

test('the home page lists real kinds of food, and each can be searched for', async () => {
  const { data: foods } = await call('GET', '/restaurants/foods');
  const names = foods.map((f) => f.name);
  assert.ok(names.includes('Biryani') && names.includes('Pizza') && !names.includes('Mains'));
  assert.equal(new Set(names.map((n) => n.toLowerCase())).size, names.length);
  for (const { name, image } of foods) assert.ok(image && (await search(name)).length > 0, name);
});
