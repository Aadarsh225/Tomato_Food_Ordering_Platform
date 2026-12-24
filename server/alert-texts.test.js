import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { startFakeMail, startFakeSms } from './fake-services.js';

const admin = browser(), agent = browser();
let sms, mail;

before(async () => {
  // Before texts and email are on, which would ask the admin for a second login step.
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  sms = await startFakeSms();
  mail = await startFakeMail();
  await pool.query("UPDATE users SET phone = '9876543219' WHERE email = 'admin@example.com'");
  await admin('POST', '/admin/team', { name: 'Sam Support', email: 'sam@example.com', phone: '9876543213', password: 'password1' });
  await admin('POST', '/admin/team', { name: 'Old Support', email: 'old@example.com', phone: '9876543218', password: 'password1' });
  await pool.query("UPDATE users SET status = 'blocked' WHERE email = 'old@example.com'");
  await agent('POST', '/auth/signup', { name: 'Ravi Kumar', email: 'ravi@example.com', phone: '9876543212', password: 'password1', role: 'agent', vehicle: 'Scooter' });
  await pool.query("UPDATE users SET status = 'active' WHERE email = 'ravi@example.com'");
});
after(() => { sms.close(); mail.close(); });

/** Presses the button, waits until the alert says how it reached staff, and closes it for the next test. */
async function press(body = { lat: 20.29, lng: 85.82 }) {
  assert.equal((await agent('POST', '/agent/help', body)).status, 201);
  for (let i = 0; i < 100; i++) {
    const [alert] = (await admin('GET', '/admin/alerts')).data;
    if (alert.sent_outside) {
      assert.equal((await admin('POST', `/admin/alerts/${alert.id}/close`, { note: 'Called; safe.' })).status, 204);
      return alert.sent_outside;
    }
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  throw new Error('The alert never said how it was sent');
}

test('the alert is texted to every active admin and support phone, with the agent\'s name, number and place', async () => {
  assert.equal(await press(), 'Texted to 2 staff phones.');
  assert.equal(sms.messages.length, 1);
  const [{ template_id: template, recipients }] = sms.messages;
  assert.equal(template, 'test-alert-template');
  assert.deepEqual(recipients.map((r) => r.mobiles).sort(), ['919876543213', '919876543219'], 'not the blocked support person');
  assert.deepEqual([recipients[0].name, recipients[0].phone, recipients[0].place], ['Ravi Kumar', '9876543212', '20.29000,85.82000']);
  assert.equal(mail.emails.length, 0, 'no email when the text went');
});

test('when the text fails, it is emailed to each of them instead', async () => {
  sms.isDown = true;
  assert.equal(await press(), 'The text message failed, so it was emailed to 2 staff.');
  for (let i = 0; i < 100 && mail.emails.length < 2; i++) await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(mail.emails.length, 2);
  const email = mail.emails.find((e) => e.includes('sam@example.com'));
  assert.match(email, /Emergency: Ravi Kumar needs help/);
  assert.match(email, /Call them now: 9876543212/);
  assert.match(email, /openstreetmap\.org\/\?mlat=20\.29&mlon=85\.82/);
  sms.isDown = false;
});

test('without texts set up it goes by email, and with neither the alert says so', async () => {
  const key = process.env.MSG91_ALERT_TEMPLATE_ID;
  process.env.MSG91_ALERT_TEMPLATE_ID = '';
  mail.emails.length = 0;
  assert.equal(await press(), 'Emailed to 2 staff.');
  const user = process.env.EMAIL_USER;
  process.env.EMAIL_USER = '';
  assert.equal(await press({}), 'No text messages or email are set up. Only staff with Tomato open were told.');
  Object.assign(process.env, { MSG91_ALERT_TEMPLATE_ID: key, EMAIL_USER: user });
  assert.equal(sms.messages.length, 1, 'no more texts were sent');
});
