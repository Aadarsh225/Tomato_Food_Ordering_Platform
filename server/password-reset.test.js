import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { startFakeMail } from './fake-services.js';

const customer = browser();
const account = { name: 'Riya Das', phone: '9876543210', email: 'riya@example.com', password: 'password1', role: 'customer' };
const anyone = browser();
const forgot = (email) => anyone('POST', '/auth/forgot', { email }).then((r) => r.status);
const reset = (token, password) => anyone('POST', '/auth/reset', { token, password }).then((r) => r.status);
const login = (password) => browser()('POST', '/auth/login', { email: account.email, password }).then((r) => r.status);
let mail;

before(async () => {
  await customer('POST', '/auth/signup', account);
  assert.equal(await forgot(account.email), 503, 'not set up');
  mail = await startFakeMail();
});
after(() => mail.close());

async function nextEmail() {
  for (let i = 0; i < 100 && !mail.emails.length; i++) await new Promise((resolve) => setTimeout(resolve, 30));
  return mail.emails.shift();
}
const tokenIn = (email) => email.match(/\/reset-password#([\w-]{43})/)[1];

test('a link sent by email sets a new password once and logs out every device', async () => {
  assert.equal(await forgot('  RIYA@example.com '), 204);
  const email = await nextEmail();
  assert.match(email, /To: riya@example.com/);
  const token = tokenIn(email);
  assert.equal((await pool.query('SELECT 1 FROM password_resets WHERE token_hash = $1', [token])).rowCount, 0, 'only the hash is stored');
  assert.equal(await reset(token, 'short'), 400);
  assert.equal(await reset('wrong', 'password2'), 409);
  assert.equal(await reset(token, 'password2'), 204);
  assert.equal(await reset(token, 'password3'), 409, 'used');
  assert.equal((await customer('GET', '/orders')).status, 401);
  assert.deepEqual([await login('password1'), await login('password2')], [401, 200]);
});

test('a new link replaces the old one, and links expire', async () => {
  await forgot(account.email);
  const first = tokenIn(await nextEmail());
  await forgot(account.email);
  const second = tokenIn(await nextEmail());
  assert.equal(await reset(first, 'password4'), 409);
  await pool.query("UPDATE password_resets SET expires_at = now() - interval '1 second'");
  assert.equal(await reset(second, 'password4'), 409);
});

test('an unknown email gets the same answer and no email, and requests are limited', async () => {
  assert.equal(await forgot('nobody@example.com'), 204);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(mail.emails.length, 0);
  assert.equal(await forgot('not an email'), 400);
  assert.equal(await forgot(account.email), 429, 'a fourth request within the hour');
});
