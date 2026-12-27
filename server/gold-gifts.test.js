import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { GOLD } from './pricing.js';

const riya = browser(), priya = browser(), sam = browser();
const card = { gold: true, amount: 5000, recipientName: 'Priya Nair', message: 'Free delivery on me', from: 'wallet' };
const DAY = 86_400_000;
const goldUntil = async (who) => (await who('GET', '/wallet')).data.gold.until;

before(async () => {
  for (const [who, name] of [[riya, 'Riya Das'], [priya, 'Priya Nair'], [sam, 'Sam']]) {
    await who('POST', '/auth/signup', { name, email: `${name.split(' ')[0]}@example.com`, phone: '9876543210', password: 'password1', role: 'customer' });
  }
  await riya('POST', '/wallet/add', { amount: 1000 });
});

test('a Gold gift costs what Gold does, whatever amount is sent, and gives its days', async () => {
  const bought = await riya('POST', '/wallet/gift-cards', card);
  assert.equal(bought.status, 201);
  assert.equal((await riya('GET', '/wallet')).data.balance, 1000 - GOLD.price);
  const { sent, gold } = (await riya('GET', '/wallet/gift-cards')).data;
  assert.deepEqual([sent[0].amount, sent[0].gold_days], [GOLD.price, GOLD.days]);
  assert.deepEqual(gold, { price: GOLD.price, days: GOLD.days, free_delivery_from: GOLD.free_delivery_from });

  assert.equal(await goldUntil(priya), null);
  const redeemed = await priya('POST', '/wallet/gift-cards/redeem', { code: bought.data.code });
  assert.deepEqual(redeemed.data, { amount: 0, gold_days: GOLD.days });
  assert.ok(Math.abs(Date.parse(await goldUntil(priya)) - Date.now() - GOLD.days * DAY) < 60_000);
  assert.equal((await priya('GET', '/wallet')).data.balance, 0, 'no wallet money');
  assert.equal((await priya('POST', '/wallet/gift-cards/redeem', { code: bought.data.code })).status, 409, 'used once');
  assert.equal((await priya('GET', '/wallet/gift-cards')).data.received[0].gold_days, GOLD.days);
});

test('Gold from a gift goes on top of Gold the friend already has, even with a full wallet', async () => {
  await pool.query("UPDATE users SET gold_until = now() + interval '30 days' WHERE email = 'sam@example.com'");
  await pool.query("INSERT INTO wallet_entries (user_id, amount, kind) SELECT id, 10000, 'added' FROM users WHERE email = 'sam@example.com'");
  const { data: { code } } = await riya('POST', '/wallet/gift-cards', { ...card, recipientName: 'Sam' });
  assert.equal((await sam('POST', '/wallet/gift-cards/redeem', { code })).status, 200);
  assert.ok(Math.abs(Date.parse(await goldUntil(sam)) - Date.now() - (30 + GOLD.days) * DAY) < 60_000);
});
