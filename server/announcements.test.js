import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { notificationsSaved } from './live.js';

const admin = browser(), agent = browser(), sleepy = browser(), customer = browser();
const person = (name, email) => ({ name, email, phone: '9876543210', password: 'password1' });
let ids;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  const [{ id: restaurantId }] = (await customer('GET', '/restaurants?q=forno')).data;
  await admin('POST', `/admin/restaurants/${restaurantId}/login`, { ...person('Rosa Kitchen', 'rosa@example.com'), phone: '9876543211' });
  await agent('POST', '/auth/signup', { ...person('Imran', 'imran@example.com'), role: 'agent', vehicle: 'Scooter' });
  await sleepy('POST', '/auth/signup', { ...person('Pending Pal', 'pending@example.com'), role: 'agent', vehicle: 'Scooter' });
  await customer('POST', '/auth/signup', { ...person('Riya Das', 'riya@example.com'), role: 'customer' });
  const { rows } = await pool.query("SELECT email, id FROM users WHERE email LIKE '%@example.com'");
  ids = Object.fromEntries(rows.map((r) => [r.email.split('@')[0], r.id]));
  await pool.query("UPDATE users SET status = CASE WHEN id = $1 THEN 'active' ELSE 'pending' END WHERE id = ANY($2)", [ids.imran, [ids.imran, ids.pending]]);
});

/** The notification titles each of these people has, once the saving queue has caught up. */
async function inbox(...names) {
  await notificationsSaved();
  const { rows } = await pool.query('SELECT user_id, title, body, url FROM notifications WHERE user_id = ANY($1) ORDER BY id', [names.map((n) => ids[n])]);
  return Object.fromEntries(names.map((n) => [n, rows.filter((r) => r.user_id === ids[n]).map((r) => `${r.title} | ${r.body} | ${r.url}`)]));
}

test('an admin sends an announcement to every active agent, or every restaurant login', async () => {
  const sent = await admin('POST', '/admin/announcements', { audience: 'agents', title: ' Rain today ', body: 'Rush pay is on from 6 pm.' });
  assert.equal(sent.status, 201);
  const agents = (await pool.query("SELECT count(*)::int AS n FROM users WHERE role = 'agent' AND status = 'active'")).rows[0].n;
  assert.equal(sent.data.recipients, agents);
  assert.deepEqual(await inbox('imran', 'pending', 'rosa', 'riya'), { imran: ['Rain today | Rush pay is on from 6 pm. | /agent'], pending: [], rosa: [], riya: [] });

  assert.equal((await admin('POST', '/admin/announcements', { audience: 'restaurants', title: 'Diwali week' })).status, 201);
  assert.deepEqual((await inbox('rosa')).rosa, ['Diwali week |  | /kitchen']);

  const list = (await admin('GET', '/admin/announcements')).data;
  assert.deepEqual(list.map((a) => [a.audience, a.title, a.sent_by]), [['restaurants', 'Diwali week', 'Tomato Admin'], ['agents', 'Rain today', 'Tomato Admin']]);
});

test('announcements need an audience and a short title, and only admins send them', async () => {
  const send = (body, who = admin) => who('POST', '/admin/announcements', body);
  assert.equal((await send({ audience: 'customers', title: 'Hi' })).data.error, 'Choose agents or restaurants.');
  assert.equal((await send({ audience: 'agents', title: '  ' })).data.error, 'Write a title of up to 80 characters.');
  assert.equal((await send({ audience: 'agents', title: 'x'.repeat(81) })).status, 400);
  assert.equal((await send({ audience: 'agents', title: 'Hi', body: 'x'.repeat(501) })).data.error, 'Keep the message to 500 characters.');
  assert.equal((await send({ audience: 'agents', title: 'Hi' }, agent)).status, 403);
  assert.equal((await agent('GET', '/admin/announcements')).status, 403);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM announcements')).rows[0].n, 2);
});
