import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browser, pool } from './test-app.js';
import { startFakeSms } from './fake-services.js';

const phone = '9123456780';
const signup = (role, email, extra = {}) => browser()('POST', '/auth/signup', { name: 'Asha Rao', email, phone, password: 'password1', role, ...extra });
const ask = (who = browser()) => who('POST', '/auth/code', { phone });

test('a customer logs in with a code shown on screen, only while the demo is turned on', async () => {
  process.env.SMS_DEMO = '';
  assert.equal((await browser()('GET', '/auth/code')).data.on, false);
  assert.equal((await ask()).status, 503);
  process.env.SMS_DEMO = '1';
  assert.equal((await browser()('GET', '/auth/code')).data.on, true);

  assert.equal((await ask()).status, 404, 'no account yet');
  assert.equal((await browser()('POST', '/auth/code', { phone: '12345' })).status, 400);
  await signup('customer', 'asha@example.com');
  await signup('agent', 'asha.rides@example.com', { vehicle: 'Scooter' });

  const me = browser();
  const { status, data } = await ask(me);
  assert.equal(status, 200);
  assert.match(data.demoCode, /^\d{6}$/);
  const { rows: [saved] } = await pool.query('SELECT code_hash FROM login_codes WHERE phone = $1', [phone]);
  assert.notEqual(saved.code_hash, data.demoCode, 'only the hash is stored');

  const wrong = data.demoCode === '000000' ? '000001' : '000000';
  const miss = await me('POST', '/auth/code/login', { phone, code: wrong });
  assert.deepEqual([miss.status, miss.data.error], [401, 'That code is not right. 4 tries left.']);
  const ok = await me('POST', '/auth/code/login', { phone, code: data.demoCode });
  assert.equal(ok.status, 200);
  assert.deepEqual([ok.data.email, ok.data.role], ['asha@example.com', 'customer'], 'the customer, never the agent with the same number');
  assert.equal((await me('GET', '/auth/me')).data.email, 'asha@example.com');
  assert.equal((await me('POST', '/auth/code/login', { phone, code: data.demoCode })).status, 401, 'a code works once');
});

test('five wrong tries use up a code, and a second customer on the number means email only', async () => {
  process.env.SMS_DEMO = '1';
  const { data } = await ask();
  const wrong = data.demoCode === '000000' ? '000001' : '000000';
  for (let i = 0; i < 5; i++) await browser()('POST', '/auth/code/login', { phone, code: wrong });
  const late = await browser()('POST', '/auth/code/login', { phone, code: data.demoCode });
  assert.deepEqual([late.status, late.data.error], [401, 'This code has expired. Ask for a new one.']);

  await pool.query("UPDATE login_codes SET expires_at = now() - interval '1 second'");
  await signup('customer', 'asha.two@example.com');
  assert.equal((await ask()).status, 404);
});

test('asking for codes is limited per number', async () => {
  process.env.SMS_DEMO = '1';
  const other = '9988776655';
  await browser()('POST', '/auth/signup', { name: 'Ravi K', email: 'ravi@example.com', phone: other, password: 'password1', role: 'customer' });
  const statuses = [];
  for (let i = 0; i < 6; i++) statuses.push((await browser()('POST', '/auth/code', { phone: other })).status);
  assert.deepEqual(statuses, [200, 200, 200, 200, 200, 429]);
});

test('with MSG91 keys, the code is sent by text message and never shown on screen', async () => {
  process.env.SMS_DEMO = '1';
  const sms = await startFakeSms();
  try {
    const mobile = '9876501234';
    await browser()('POST', '/auth/signup', { name: 'Ravi Sen', email: 'ravi.sen@example.com', phone: mobile, password: 'password1', role: 'customer' });
    const me = browser();
    assert.equal((await me('GET', '/auth/code')).data.on, true);
    const { status, data } = await me('POST', '/auth/code', { phone: mobile });
    assert.deepEqual([status, data.demoCode], [200, undefined], 'not shown even with the demo on');
    const [message] = sms.messages;
    assert.deepEqual([message.template_id, message.recipients[0].mobiles], ['test-template', `91${mobile}`]);
    assert.match(message.recipients[0].otp, /^\d{6}$/);
    const login = await me('POST', '/auth/code/login', { phone: mobile, code: message.recipients[0].otp });
    assert.deepEqual([login.status, login.data.name], [200, 'Ravi Sen']);

    sms.isDown = true;
    const failed = await me('POST', '/auth/code', { phone: mobile });
    assert.deepEqual([failed.status, failed.data.error], [502, 'We could not send the text message. Try again in a minute, or log in with your email.']);
  } finally {
    sms.close();
    process.env.MSG91_AUTH_KEY = '';
  }
});
