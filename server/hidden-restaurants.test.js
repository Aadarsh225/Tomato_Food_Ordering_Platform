import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const customer = browser(), agent = browser();
let forno;

before(async () => {
  await customer('POST', '/auth/signup', { name: 'Riya', email: 'riya@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
  await agent('POST', '/auth/signup', { name: 'Imran', email: 'imran@example.com', phone: '9876543211', password: 'password1', role: 'agent', vehicle: 'Scooter' });
  forno = (await customer('GET', '/restaurants?q=forno')).data[0];
});

const hidden = async () => (await customer('GET', '/favourites/hidden')).data;

test('a customer hides a restaurant, sees it listed, and shows it again', async () => {
  assert.deepEqual(await hidden(), []);
  assert.equal((await customer('PUT', `/favourites/hidden/${forno.id}`)).status, 204);
  assert.equal((await customer('PUT', `/favourites/hidden/${forno.id}`)).status, 204, 'hiding twice is fine');
  assert.deepEqual(await hidden(), [{ id: forno.id, name: 'Forno Rosso', area: forno.area }]);
  assert.equal((await customer('PUT', '/favourites/hidden/999999')).status, 404);
  assert.deepEqual((await customer('GET', '/account/data')).data.hidden_restaurants, [{ restaurant: 'Forno Rosso' }]);

  assert.equal((await customer('DELETE', `/favourites/hidden/${forno.id}`)).status, 204);
  assert.deepEqual(await hidden(), []);
  assert.equal((await agent('GET', '/favourites/hidden')).status, 403, 'customers only');
});

test('deleting the account forgets hidden restaurants', async () => {
  await customer('PUT', `/favourites/hidden/${forno.id}`);
  assert.equal((await customer('POST', '/auth/delete-account', { password: 'password1' })).status, 204);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM hidden_restaurants')).rows[0].n, 0);
});
