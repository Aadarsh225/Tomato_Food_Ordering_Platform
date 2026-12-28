import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { notificationsSaved } from './live.js';

const admin = browser(), kitchen = browser(), fan = browser(), hider = browser(), other = browser();
const owner = { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' };
let restaurantId, penne;

const signup = (who, name, n) => who('POST', '/auth/signup', { name, email: `${name.toLowerCase()}@example.com`, phone: `98765432${n}`, password: 'password1', role: 'customer' });
const notes = async (email) => {
  await notificationsSaved();
  return (await pool.query('SELECT n.title, n.body, n.url FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.email = $1 ORDER BY n.id', [email])).rows;
};

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  [{ id: restaurantId }] = (await fan('GET', '/restaurants?q=forno')).data;
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, owner);
  await kitchen('POST', '/auth/login', owner);
  await signup(fan, 'Asha', 20); await signup(hider, 'Hari', 21); await signup(other, 'Omar', 22);
  penne = (await fan('GET', `/restaurants/${restaurantId}`)).data.menu.find((d) => d.name === 'Penne Arrabbiata');
  for (const who of [fan, hider]) assert.equal((await who('PUT', `/favourites/dishes/${penne.id}`)).status < 300, true);
  await hider('PUT', `/favourites/hidden/${restaurantId}`);
});

const price = (p) => kitchen('PUT', `/kitchen/items/${penne.id}`, { ...penne, price: p });

test('fans of a dish hear when it gets cheaper, once a day', async () => {
  assert.equal((await price(299)).status, 204, 'dearer: nobody is told');
  assert.deepEqual(await notes('asha@example.com'), []);

  assert.equal((await price(249)).status, 204);
  assert.deepEqual(await notes('asha@example.com'), [{ title: 'Penne Arrabbiata is now ₹249', body: 'It was ₹299 at Forno Rosso. You saved it as a favourite dish.', url: `/restaurants/${restaurantId}` }]);
  assert.deepEqual(await notes('hari@example.com'), [], 'hid the restaurant');
  assert.deepEqual(await notes('omar@example.com'), [], 'not a fan');

  await price(279); await price(229);
  assert.equal((await notes('asha@example.com')).length, 1, 'a second cut the same day is not told');
});

test('an admin cut is told too', async () => {
  await pool.query('DELETE FROM price_changes');
  assert.equal((await admin('PUT', `/admin/items/${penne.id}`, { ...penne, price: 199 })).status, 204);
  assert.equal((await notes('asha@example.com')).at(-1).title, 'Penne Arrabbiata is now ₹199');
});
