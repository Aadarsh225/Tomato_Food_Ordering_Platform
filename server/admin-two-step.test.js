import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browser, pool } from './test-app.js';
import { startFakeMail, startFakeSms } from './fake-services.js';

const login = { email: 'admin@example.com', password: 'admin-test-password' };
const codeIn = async (mail) => {
  for (let i = 0; i < 100 && !mail.emails.length; i++) await new Promise((done) => setTimeout(done, 30));
  return mail.emails.shift()?.match(/Your code is (\d{6})/)?.[1];
};

test('without email or SMS set up, an admin logs in with the password alone', async () => {
  const { status, data } = await browser()('POST', '/auth/login', login);
  assert.deepEqual([status, data.role, data.twoStep], [200, 'admin', undefined]);
});

test('with email set up, an admin also needs the code sent by email; other people do not', async () => {
  const mail = await startFakeMail();
  try {
    const admin = browser();
    const first = await admin('POST', '/auth/login', login);
    assert.deepEqual([first.status, first.data.twoStep, first.data.sentTo, first.setCookie], [200, true, 'admin@example.com', null], 'no session yet');
    assert.equal((await admin('GET', '/admin/activity')).status, 401);
    const code = await codeIn(mail);
    assert.match(code, /^\d{6}$/);
    assert.equal((await pool.query('SELECT count(*)::int FROM admin_login_codes WHERE code_hash = $1', [code])).rows[0].count, 0, 'only the hash is kept');

    const wrong = code === '000000' ? '000001' : '000000';
    const miss = await admin('POST', '/auth/login/code', { token: first.data.token, code: wrong });
    assert.deepEqual([miss.status, miss.data.error], [401, 'That code is not right. 4 tries left.']);
    const ok = await admin('POST', '/auth/login/code', { token: first.data.token, code });
    assert.deepEqual([ok.status, ok.data.role], [200, 'admin']);
    assert.equal((await admin('GET', '/admin/activity')).status, 200);
    assert.equal((await browser()('POST', '/auth/login/code', { token: first.data.token, code })).status, 401, 'a code works once');

    // Five wrong codes end it, even if the right one comes next.
    const again = (await browser()('POST', '/auth/login', login)).data;
    const next = await codeIn(mail);
    for (let i = 0; i < 5; i++) await browser()('POST', '/auth/login/code', { token: again.token, code: next === '000000' ? '000001' : '000000' });
    assert.equal((await browser()('POST', '/auth/login/code', { token: again.token, code: next })).status, 401);

    const customer = browser();
    await customer('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
    const plain = await customer('POST', '/auth/login', { email: 'asha@example.com', password: 'password1' });
    assert.deepEqual([plain.data.role, plain.data.twoStep], ['customer', undefined]);
  } finally {
    mail.close();
    process.env.EMAIL_USER = '';
  }
});

test('with SMS set up, the code goes to the admin\'s phone', async () => {
  const sms = await startFakeSms();
  try {
    assert.equal((await browser()('POST', '/auth/login', login)).data.role, 'admin', 'no phone to text, so the password alone');
    await pool.query("UPDATE users SET phone = '9876500000' WHERE role = 'admin'");
    const admin = browser();
    const { data } = await admin('POST', '/auth/login', login);
    assert.equal(data.sentTo, 'your phone ending 0000');
    const [message] = sms.messages;
    assert.equal(message.recipients[0].mobiles, '919876500000');
    assert.equal((await admin('POST', '/auth/login/code', { token: data.token, code: message.recipients[0].otp })).status, 200);
  } finally {
    sms.close();
    process.env.MSG91_AUTH_KEY = '';
  }
});
