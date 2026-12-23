import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser, pool, server } from './test-app.js';
import { checkPapers } from './documents.js';
import { goOffline } from './dispatch.js';

const admin = browser(), agent = browser(), other = browser(), customer = browser();
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
const india = (days) => new Date(Date.now() + 5.5 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
let agentId, agentCookie;

before(async () => {
  process.env.AGENT_DOCUMENTS_OPTIONAL = '0';
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  const signed = await agent('POST', '/auth/signup', { name: 'Ravi Kumar', email: 'ravi@example.com', phone: '9876543212', password: 'password1', role: 'agent', vehicle: 'Scooter' });
  agentCookie = signed.setCookie.split(';')[0];
  ({ rows: [{ id: agentId }] } = await pool.query("SELECT id FROM users WHERE email = 'ravi@example.com'"));
  await other('POST', '/auth/signup', { name: 'Imran', email: 'imran@example.com', phone: '9876543213', password: 'password1', role: 'agent', vehicle: 'Scooter' });
  await customer('POST', '/auth/signup', { name: 'Asha', email: 'asha@example.com', phone: '9876543210', password: 'password1', role: 'customer' });
});

const base = () => `http://127.0.0.1:${server.address().port}/api`;
const upload = async (kind, cookie = agentCookie, body = png) => {
  const res = await fetch(`${base()}/agent/documents/${kind}/file`, { method: 'POST', headers: { cookie, 'Content-Type': 'image/png' }, body });
  return { status: res.status, data: await res.json() };
};
const send = async (kind, number, expires) => agent('PUT', `/agent/documents/${kind}`, { number, expires_on: expires, file: (await upload(kind)).data.path });
const approveAgent = () => admin('PATCH', `/admin/agents/${agentId}`, { status: 'active' });

test('a waiting agent uploads both papers; the photos are private', async () => {
  assert.deepEqual((await agent('GET', '/agent/documents')).data.map((d) => [d.kind, d.status]), [['licence', undefined], ['vehicle', undefined]]);
  assert.equal((await upload('licence', agentCookie, Buffer.from('not a photo'))).status, 400);
  assert.equal((await upload('passport')).status, 404);
  const { data: { path } } = await upload('licence');
  for (const body of [{ number: 'x', expires_on: india(400), file: path }, { number: 'OD02 20190012345', expires_on: india(-1), file: path }, { number: 'OD02 20190012345', expires_on: india(400), file: 'aaaaaaaaaaaaaaaaaaaaaaaa.png' }]) {
    assert.equal((await agent('PUT', '/agent/documents/licence', body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await agent('PUT', '/agent/documents/licence', { number: 'od02 20190012345', expires_on: india(400), file: path })).status, 204);
  assert.equal((await send('vehicle', 'OD02AB1234', india(300))).status, 204);
  const docs = (await agent('GET', '/agent/documents')).data;
  assert.deepEqual(docs.map((d) => [d.number, d.status]), [['OD02 20190012345', 'pending'], ['OD02AB1234', 'pending']]);

  assert.equal((await fetch(`${base()}/agent/documents/licence/file`, { headers: { cookie: agentCookie } })).status, 200);
  assert.equal((await other('GET', '/agent/documents/licence/file')).status, 404, 'another agent sees only their own');
  assert.equal((await customer('GET', `/admin/agents/${agentId}/documents/licence/file`)).status, 403);
  assert.equal((await fetch(`${base().replace('/api', '')}/uploads-documents/${path}`)).status !== 200, true, 'not served as a public file');
});

test('an admin approves the papers before the agent, and a decline needs a reason', async () => {
  assert.equal((await approveAgent()).status, 409, 'not before the papers are checked');
  assert.equal((await admin('POST', `/admin/agents/${agentId}/documents/vehicle`, { approve: false })).status, 400);
  assert.equal((await admin('POST', `/admin/agents/${agentId}/documents/vehicle`, { approve: false, note: 'The photo is blurry' })).status, 204);
  assert.equal((await admin('POST', `/admin/agents/${agentId}/documents/licence`, { approve: true })).status, 204);
  assert.equal((await admin('POST', `/admin/agents/${agentId}/documents/licence`, { approve: true })).status, 409, 'already checked');
  const listed = (await admin('GET', '/admin/agents')).data.find((a) => a.id === agentId).documents;
  assert.deepEqual(listed.map((d) => [d.kind, d.status, d.note]), [['licence', 'approved', ''], ['vehicle', 'declined', 'The photo is blurry']]);
  assert.equal((await approveAgent()).status, 409);

  assert.equal((await send('vehicle', 'OD02AB1234', india(300))).status, 204);
  assert.equal((await admin('POST', `/admin/agents/${agentId}/documents/vehicle`, { approve: true })).status, 204);
  assert.equal((await approveAgent()).status, 200);
  await agent('POST', '/auth/login', { email: 'ravi@example.com', password: 'password1' });
  assert.equal((await agent('PUT', '/agent/online', { online: true })).status, 204);
});

test('a week before expiry the agent is reminded once; once expired they go offline and cannot come back', async () => {
  await pool.query("UPDATE agent_documents SET expires_on = (now() AT TIME ZONE 'Asia/Kolkata')::date + 5 WHERE agent_id = $1 AND kind = 'licence'", [agentId]);
  await checkPapers(goOffline);
  await checkPapers(goOffline);
  const reminders = async () => (await pool.query("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND title LIKE 'Your driving licence expires%'", [agentId])).rows[0].n;
  for (let i = 0; i < 50 && !(await reminders()); i++) await new Promise((r) => setTimeout(r, 20));
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(await reminders(), 1);
  assert.equal((await pool.query('SELECT is_online FROM users WHERE id = $1', [agentId])).rows[0].is_online, true, 'still fine until it expires');

  await pool.query("UPDATE agent_documents SET expires_on = (now() AT TIME ZONE 'Asia/Kolkata')::date - 1 WHERE agent_id = $1 AND kind = 'licence'", [agentId]);
  await checkPapers(goOffline);
  assert.equal((await pool.query('SELECT is_online FROM users WHERE id = $1', [agentId])).rows[0].is_online, false);
  assert.equal((await agent('PUT', '/agent/online', { online: true })).status, 409);
  assert.equal((await agent('GET', '/agent/documents')).data[0].expired, true);

  assert.equal((await send('licence', 'OD02 20190012345', india(3000))).status, 204);
  assert.equal((await agent('PUT', '/agent/online', { online: true })).status, 409, 'the renewed one is checked first');
  await admin('POST', `/admin/agents/${agentId}/documents/licence`, { approve: true });
  assert.equal((await agent('PUT', '/agent/online', { online: true })).status, 204);
});
