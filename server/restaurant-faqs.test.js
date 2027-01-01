import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser } from './test-app.js';

const admin = browser(), owner = browser(), staff = browser(), guest = browser();
let forno;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  forno = (await guest('GET', '/restaurants?q=forno')).data[0].id;
  await admin('POST', `/admin/restaurants/${forno}/login`, { name: 'Rosa', email: 'rosa@example.com', phone: '9876543211', password: 'password1' });
  await owner('POST', '/auth/login', { email: 'rosa@example.com', password: 'password1' });
  await owner('POST', '/kitchen/staff', { name: 'Sam', email: 'sam@example.com', phone: '9876543212', password: 'password1' });
  await staff('POST', '/auth/login', { email: 'sam@example.com', password: 'password1' });
});

const save = (faqs, who = owner) => who('PUT', '/kitchen/faqs', { faqs });
const faq = { q: 'Do you use onion and garlic?', a: 'Yes, but we can leave them out. Add a note to your order.' };

test('the owner answers common questions, and customers see them', async () => {
  assert.deepEqual((await guest('GET', `/restaurants/${forno}`)).data.faqs, []);
  assert.equal((await save([{ q: 'Why?', a: 'Because' }])).data.error, 'Write question 1 in 5 to 120 characters.');
  assert.equal((await save([faq, { q: 'Is there parking?', a: '' }])).data.error, 'Write the answer to question 2 in 2 to 300 characters.');
  assert.equal((await save(Array(9).fill(faq))).status, 400);
  assert.equal((await save([faq], staff)).status, 403, 'only the owner');

  assert.equal((await save([{ q: '  Is there   parking? ', a: 'Yes, two-wheelers only.' }, faq])).status, 204);
  const faqs = [{ q: 'Is there parking?', a: 'Yes, two-wheelers only.' }, faq];
  assert.deepEqual((await guest('GET', `/restaurants/${forno}`)).data.faqs, faqs, 'tidied, in the owner\'s order');
  assert.deepEqual((await owner('GET', '/kitchen/menu')).data.faqs, faqs);
  assert.equal((await save([])).status, 204, 'all can be removed');
  assert.deepEqual((await guest('GET', `/restaurants/${forno}`)).data.faqs, []);
});
