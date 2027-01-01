import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const customer = browser(), other = browser(), agent = browser();
let customerId;

before(async () => {
  customerId = (await customer('POST', '/auth/signup', { name: 'Riya', email: 'riya@example.com', phone: '9876543210', password: 'password1', role: 'customer' })).data.id;
  const otherId = (await other('POST', '/auth/signup', { name: 'Omar', email: 'omar@example.com', phone: '9876543213', password: 'password1', role: 'customer' })).data.id;
  await agent('POST', '/auth/signup', { name: 'Sonu', email: 'sonu@example.com', phone: '9876543212', password: 'password1', role: 'agent', vehicle: 'Scooter' });
  await pool.query(
    `INSERT INTO wallet_entries (user_id, amount, kind, created_at) VALUES
       ($1, 500, 'added', '2026-12-30 06:00Z'), ($1, -120, 'gift_sent', '2026-12-31 18:45Z'), ($1, 75, 'added', '2027-01-01 10:00Z'), ($2, 999, 'added', now())`,
    [customerId, otherId],
  );
});

test('a customer downloads their wallet statement with a running balance', async () => {
  const res = await customer('GET', '/wallet/statement');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/csv/);
  assert.match(res.headers.get('content-disposition'), /attachment; filename="tomato-wallet-statement.csv"/);
  assert.deepEqual(res.data.replace(/^\uFEFF/, '').trim().split('\r\n'), [
    'Date (India time),What,Order,Amount (Rs),Balance after (Rs)',
    '2026-12-30 11:30,Money added,,500,500',
    '2027-01-01 00:15,Gift card you sent,,-120,380',
    '2027-01-01 15:30,Money added,,75,455',
  ], 'oldest first, India time, only their own');
  assert.equal((await agent('GET', '/wallet/statement')).status, 403);
});
