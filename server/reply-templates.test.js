import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser } from './test-app.js';

const admin = browser(), owner = browser(), staff = browser(), other = browser(), customer = browser();

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  const [first, second] = (await customer('GET', '/restaurants')).data;
  const rosa = { name: 'Rosa Kitchen', email: 'rosa@example.com', phone: '9876543211', password: 'password1' };
  await admin('POST', `/admin/restaurants/${first.id}/login`, rosa);
  await owner('POST', '/auth/login', rosa);
  const cook = { name: 'Cook', email: 'cook@example.com', phone: '9876543212', password: 'password1' };
  await owner('POST', '/kitchen/staff', cook);
  await staff('POST', '/auth/login', cook);
  const omar = { name: 'Omar', email: 'omar@example.com', phone: '9876543213', password: 'password1' };
  await admin('POST', `/admin/restaurants/${second.id}/login`, omar);
  await other('POST', '/auth/login', omar);
});

test('an owner keeps up to 10 saved replies of their own', async () => {
  const saved = await owner('POST', '/kitchen/reply-templates', { text: '  Thank you, {name}! See you again soon.  ' });
  assert.deepEqual([saved.status, saved.data.text], [201, 'Thank you, {name}! See you again soon.']);
  assert.equal((await owner('POST', '/kitchen/reply-templates', { text: 'ok' })).status, 400);
  assert.equal((await staff('GET', '/kitchen/reply-templates')).status, 403, 'not for kitchen staff');
  assert.deepEqual((await other('GET', '/kitchen/reply-templates')).data, [], "another restaurant's are its own");
  assert.equal((await other('DELETE', `/kitchen/reply-templates/${saved.data.id}`)).status, 404);

  for (let i = 2; i <= 10; i++) assert.equal((await owner('POST', '/kitchen/reply-templates', { text: `Reply number ${i}` })).status, 201);
  const full = await owner('POST', '/kitchen/reply-templates', { text: 'One too many' });
  assert.equal(full.status, 409);
  assert.match(full.data.error, /up to 10/);
  assert.equal((await owner('DELETE', `/kitchen/reply-templates/${saved.data.id}`)).status, 204);
  assert.equal((await owner('GET', '/kitchen/reply-templates')).data.length, 9);
});
