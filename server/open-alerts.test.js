import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser, pool } from './test-app.js';
import { tellOpenAlerts } from './open-alerts.js';

const admin = browser(), customer = browser(), stranger = browser();
let closedId, openId, customerId;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  customerId = (await customer('POST', '/auth/signup', { name: 'Riya', email: 'riya@example.com', phone: '9876543210', password: 'password1', role: 'customer' })).data.id;
  [{ id: closedId }] = (await customer('GET', '/restaurants?q=forno')).data;
  [{ id: openId }] = (await customer('GET', '/restaurants?q=smash')).data;
  // Paused for an hour, so it is closed now.
  await pool.query("UPDATE restaurants SET paused_until = now() + interval '1 hour' WHERE id = $1", [closedId]);
});

const notes = async () => (await pool.query('SELECT title, url FROM notifications WHERE user_id = $1 ORDER BY id', [customerId])).rows;
const alerts = async () => Number((await pool.query('SELECT count(*) FROM open_alerts')).rows[0].count);

test('a customer is told once when a closed restaurant opens again', async () => {
  assert.equal((await stranger('POST', `/restaurants/${closedId}/open-alert`)).status, 401);
  assert.equal((await admin('POST', `/restaurants/${closedId}/open-alert`)).status, 403);
  assert.equal((await customer('POST', '/restaurants/x/open-alert')).status, 404);
  const open = await customer('POST', `/restaurants/${openId}/open-alert`);
  assert.equal(open.status, 409);
  assert.match(open.data.error, /is open now/);

  assert.equal((await customer('POST', `/restaurants/${closedId}/open-alert`)).status, 204);
  assert.equal((await customer('POST', `/restaurants/${closedId}/open-alert`)).status, 204, 'asking twice is fine');
  assert.equal((await customer('GET', `/restaurants/${closedId}`)).data.open_alert, true);
  assert.equal((await stranger('GET', `/restaurants/${closedId}`)).data.open_alert, false);

  assert.equal(await tellOpenAlerts(), 0, 'still closed');
  await pool.query('UPDATE restaurants SET paused_until = NULL WHERE id = $1', [closedId]);
  assert.equal(await tellOpenAlerts(), 1);
  assert.equal(await tellOpenAlerts(), 0, 'only once');
  let told;
  for (let i = 0; i < 50 && !told; i++) {
    told = (await notes()).find((n) => n.url === `/restaurants/${closedId}`);
    if (!told) await new Promise((done) => setTimeout(done, 20));
  }
  assert.equal(told.title, 'Forno Rosso is open now');
  assert.equal((await customer('GET', `/restaurants/${closedId}`)).data.open_alert, false);
});

test('an alert can be cancelled, and is forgotten after a week', async () => {
  await pool.query("UPDATE restaurants SET paused_until = now() + interval '1 hour' WHERE id = $1", [closedId]);
  assert.equal((await customer('POST', `/restaurants/${closedId}/open-alert`)).status, 204);
  assert.equal((await customer('DELETE', `/restaurants/${closedId}/open-alert`)).status, 204);
  assert.equal(await alerts(), 0);

  assert.equal((await customer('POST', `/restaurants/${closedId}/open-alert`)).status, 204);
  await pool.query("UPDATE open_alerts SET created_at = now() - interval '8 days'");
  await pool.query('UPDATE restaurants SET paused_until = NULL WHERE id = $1', [closedId]);
  assert.equal(await tellOpenAlerts(), 0, 'too old to tell');
  assert.equal(await alerts(), 0);
});
