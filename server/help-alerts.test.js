import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';

const admin = browser(), agent = browser(), support = browser(), customer = browser();
let agentId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  await agent('POST', '/auth/signup', { name: 'Ravi Kumar', email: 'ravi@example.com', phone: '9876543212', password: 'password1', role: 'agent', vehicle: 'Scooter' });
  ({ rows: [{ id: agentId }] } = await pool.query("SELECT id FROM users WHERE email = 'ravi@example.com'"));
  await pool.query("UPDATE users SET status = 'active' WHERE id = $1", [agentId]);
  await admin('POST', '/admin/team', { name: 'Sam Support', email: 'sam@example.com', phone: '9876543213', password: 'password1' });
  await support('POST', '/auth/login', { email: 'sam@example.com', password: 'password1' });
  await customer('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
});

const notes = async () => (await pool.query("SELECT u.email FROM notifications n JOIN users u ON u.id = n.user_id WHERE n.title = 'Ravi Kumar needs help' ORDER BY u.email")).rows.map((r) => r.email);

test('the emergency button alerts every admin and support person once, with where the agent is', async () => {
  assert.equal((await customer('POST', '/agent/help', {})).status, 403);
  assert.equal((await customer('GET', '/admin/alerts')).status, 403);
  const first = await agent('POST', '/agent/help', { lat: 20.29, lng: 85.82 });
  assert.equal(first.status, 201);
  let seen = [];
  for (let i = 0; i < 50 && seen.length < 2; i++) { seen = await notes(); await new Promise((r) => setTimeout(r, 20)); }
  assert.deepEqual(seen, ['admin@example.com', 'sam@example.com']);

  const again = await agent('POST', '/agent/help', { lat: 'x' });
  assert.equal(again.data.id, first.data.id, 'pressing again keeps the same alert');
  await new Promise((r) => setTimeout(r, 100));
  assert.equal((await notes()).length, 2, 'and does not alert twice');

  const [alert] = (await support('GET', '/admin/alerts')).data;
  assert.deepEqual([alert.agent_name, alert.agent_phone, alert.lat, alert.lng], ['Ravi Kumar', '9876543212', 20.29, 85.82], 'the place is kept when a later press has none');
  assert.ok((await agent('GET', '/agent')).data.help);
});

test('support marks it handled with a note, which is logged; the agent can also say they are safe', async () => {
  const [alert] = (await admin('GET', '/admin/alerts')).data;
  assert.equal((await support('POST', `/admin/alerts/${alert.id}/close`, { note: ' ' })).status, 400);
  assert.equal((await support('POST', `/admin/alerts/${alert.id}/close`, { note: 'Called Ravi, bike puncture, sent help' })).status, 204);
  assert.equal((await admin('POST', `/admin/alerts/${alert.id}/close`, { note: 'again' })).status, 409);
  assert.deepEqual((await admin('GET', '/admin/alerts')).data, []);
  assert.equal((await agent('GET', '/agent')).data.help, null);
  let logged;
  for (let i = 0; i < 50 && !logged; i++) {
    ({ rows: [logged] } = await pool.query("SELECT 1 FROM admin_log WHERE path LIKE '/alerts/%/close'"));
    if (!logged) await new Promise((r) => setTimeout(r, 20));
  }
  assert.ok(logged, 'in the activity log');

  // No place sent and none known: the alert still goes out, without one.
  await pool.query('UPDATE users SET lat = NULL, lng = NULL WHERE id = $1', [agentId]);
  assert.equal((await agent('POST', '/agent/help', {})).status, 201);
  assert.equal((await admin('GET', '/admin/alerts')).data[0].lat, null);
  assert.equal((await agent('POST', '/agent/help/safe')).status, 204);
  assert.equal((await agent('POST', '/agent/help/safe')).status, 409);
  const { rows: [closed] } = await pool.query('SELECT note FROM help_alerts WHERE agent_id = $1 ORDER BY id DESC LIMIT 1', [agentId]);
  assert.equal(closed.note, 'The agent said they are safe.');
});
