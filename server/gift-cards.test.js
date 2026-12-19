import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser } from './test-app.js';

const riya = browser(), priya = browser(), sam = browser(), guest = browser();
const card = { amount: 500, recipientName: 'Priya Nair', recipientEmail: 'Priya@Example.com', message: 'Happy birthday!', from: 'demo' };
const balance = async (who) => (await who('GET', '/wallet')).data.balance;

before(async () => {
  for (const [who, name] of [[riya, 'Riya Das'], [priya, 'Priya Nair'], [sam, 'Sam']]) {
    await who('POST', '/auth/signup', { name, email: `${name.split(' ')[0]}@example.com`, phone: '9876543210', password: 'password1', role: 'customer' });
  }
});

test('a gift card is checked, paid for and listed for its sender', async () => {
  assert.equal((await guest('POST', '/wallet/gift-cards', card)).status, 401);
  for (const [extra, why] of [[{ amount: 249 }, 'too small'], [{ amount: 5001 }, 'too large'], [{ recipientName: 'P' }, 'short name'],
    [{ recipientEmail: 'not-an-email' }, 'bad email'], [{ message: 'x'.repeat(201) }, 'long message'], [{ from: 'card' }, 'unknown payment']]) {
    assert.equal((await riya('POST', '/wallet/gift-cards', { ...card, ...extra })).status, 400, why);
  }
  assert.equal((await riya('POST', '/wallet/gift-cards', { ...card, from: 'wallet' })).status, 409, 'empty wallet');

  const bought = await riya('POST', '/wallet/gift-cards', card);
  assert.equal(bought.status, 201);
  assert.match(bought.data.code, /^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
  assert.equal(bought.data.emailed, false, 'email is not set up in tests');

  await riya('POST', '/wallet/add', { amount: 1000 });
  assert.equal((await riya('POST', '/wallet/gift-cards', { ...card, amount: 300, recipientEmail: '', from: 'wallet' })).status, 201);
  assert.equal(await balance(riya), 700);

  const { sent, received } = (await riya('GET', '/wallet/gift-cards')).data;
  assert.deepEqual(sent.map((g) => [g.amount, g.recipient_email]), [[300, null], [500, 'priya@example.com']]);
  assert.deepEqual(received, []);
  assert.deepEqual((await sam('GET', '/wallet/gift-cards')).data.sent, [], 'others cannot see the codes');
});

test('a gift card is redeemed once, however the code is typed', async () => {
  const { data: { code } } = await riya('POST', '/wallet/gift-cards', { ...card, amount: 250 });
  const typed = ` ${code.toLowerCase().replaceAll('-', ' ')} `;
  const redeemed = await priya('POST', '/wallet/gift-cards/redeem', { code: typed });
  assert.deepEqual([redeemed.status, redeemed.data.amount], [200, 250]);
  assert.equal(await balance(priya), 250);
  assert.equal((await sam('POST', '/wallet/gift-cards/redeem', { code })).status, 409, 'used once');
  assert.equal((await priya('POST', '/wallet/gift-cards/redeem', { code })).status, 409);

  const [got] = (await priya('GET', '/wallet/gift-cards')).data.received;
  assert.deepEqual([got.amount, got.sender_name, got.message, got.code], [250, 'Riya', 'Happy birthday!', undefined]);
  assert.equal((await priya('GET', '/wallet')).data.entries[0].kind, 'gift');
});

test('a full wallet cannot take a card, and wrong codes are limited', async () => {
  const { data: { code } } = await riya('POST', '/wallet/gift-cards', { ...card, amount: 5000 });
  for (let i = 0; i < 2; i++) await sam('POST', '/wallet/add', { amount: 5000 });
  assert.equal((await sam('POST', '/wallet/gift-cards/redeem', { code })).status, 409, 'over ₹10,000');

  for (let i = 0; i < 10; i++) assert.equal((await sam('POST', '/wallet/gift-cards/redeem', { code: 'AAAA-BBBB-CCCC' })).status, 404);
  assert.equal((await sam('POST', '/wallet/gift-cards/redeem', { code })).status, 429, 'even the right code, for a while');
  assert.equal((await priya('POST', '/wallet/gift-cards/redeem', { code })).status, 200, 'others are not affected');
});
