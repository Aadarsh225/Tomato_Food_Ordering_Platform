import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser } from './test-app.js';
import { parseCsv } from './menu-import.js';

const admin = browser(), owner = browser(), staff = browser(), customer = browser();
let restaurantId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  const rosa = { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' };
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, rosa);
  await owner('POST', '/auth/login', rosa);
  const cook = { name: 'Cook', email: 'cook@example.com', phone: '9876543212', password: 'password1' };
  await owner('POST', '/kitchen/staff', cook);
  await staff('POST', '/auth/login', cook);
});

test('a CSV file is read with quotes, commas and line breaks inside cells', () => {
  assert.deepEqual(parseCsv('a,b\r\n"x, y","say ""hi""\nthere"\n\n,\nlast,'), [['a', 'b'], ['x, y', 'say "hi"\nthere'], ['last', '']]);
  assert.throws(() => parseCsv('a\n"open'), /never closed/);
});

const csv = [
  '\uFEFFName,Price,Section,Veg,Description',
  'Garlic Bread,₹149,Starters,yes,"Toasted, with butter"',
  'Chicken Lasagne,349,Mains,non-veg,',
  'Penne Arrabbiata,279,Pasta,yes,', // already on the menu
  'Garlic bread,99,Starters,yes,', // twice in the file
  'Tiramisu,two hundred,Desserts,yes,',
  'Panna Cotta,199,Desserts,maybe,',
  'Bruschetta,129,,yes,',
].join('\r\n');

test('the owner previews a menu file, then adds the rows that pass', async () => {
  const preview = await owner('POST', '/kitchen/menu/import', { csv });
  assert.equal(preview.status, 200);
  assert.equal(preview.data.added, 0);
  assert.deepEqual(preview.data.rows.map((r) => [r.line, r.name, r.error ?? 'ok']), [
    [2, 'Garlic Bread', 'ok'],
    [3, 'Chicken Lasagne', 'ok'],
    [4, 'Penne Arrabbiata', 'Already on your menu.'],
    [5, 'Garlic bread', 'Already earlier in this file.'],
    [6, 'Tiramisu', 'Write the price as a whole number of rupees.'],
    [7, 'Panna Cotta', 'Write yes, no or egg under veg.'],
    [8, 'Bruschetta', 'Enter a category.'],
  ]);
  const menu = async () => (await customer('GET', `/restaurants/${restaurantId}`)).data.menu;
  assert.ok(!(await menu()).some((d) => d.name === 'Chicken Lasagne'), 'a preview adds nothing');

  assert.equal((await staff('POST', '/kitchen/menu/import', { csv, save: true })).status, 403, 'only the owner');
  const saved = await owner('POST', '/kitchen/menu/import', { csv, save: true });
  assert.equal(saved.data.added, 2);
  const added = (await menu()).filter((d) => ['Garlic Bread', 'Chicken Lasagne'].includes(d.name));
  assert.deepEqual(added.map((d) => [d.name, d.price, d.category, d.is_veg, d.description]), [
    ['Garlic Bread', 149, 'Starters', true, 'Toasted, with butter'],
    ['Chicken Lasagne', 349, 'Mains', false, ''],
  ]);
  assert.equal((await owner('POST', '/kitchen/menu/import', { csv, save: true })).data.added, 0, 'a second upload adds nothing twice');
});

test('a file must name its columns and not be too long', async () => {
  const bad = await owner('POST', '/kitchen/menu/import', { csv: 'Dish,Cost\nSoup,99' });
  assert.equal(bad.status, 400);
  assert.match(bad.data.error, /name, price, section, veg/);
  assert.equal((await owner('POST', '/kitchen/menu/import', { csv: '' })).status, 400);
  assert.equal((await owner('POST', '/kitchen/menu/import', { csv: 'name,price,section,veg' })).status, 400);
  const long = ['name,price,section,veg', ...Array.from({ length: 201 }, (_, i) => `Dish ${i},99,Mains,yes`)].join('\n');
  assert.match((await owner('POST', '/kitchen/menu/import', { csv: long })).data.error, /up to 200/);
});

test('an admin can add dishes from a file for any restaurant', async () => {
  const res = await admin('POST', `/admin/restaurants/${restaurantId}/menu/import`, { csv: 'name,price,section,veg\nMinestrone,189,Soups,yes', save: true });
  assert.deepEqual([res.status, res.data.added], [200, 1]);
  assert.equal((await admin('POST', '/admin/restaurants/99999/menu/import', { csv: 'name,price,section,veg\nSoup,1,Soups,yes' })).status, 404);
});
