import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { browser } from './test-app.js';

const admin = browser(), visitor = browser();
let restaurant, body;

before(async () => {
  await admin('POST', '/auth/login', { email: 'admin@example.com', password: 'admin-test-password' });
  const [{ id }] = (await visitor('GET', '/restaurants?q=forno')).data;
  restaurant = (await visitor('GET', `/restaurants/${id}`)).data;
  body = { ...restaurant, is_open: restaurant.taking_orders };
});

const save = (extra) => admin('PUT', `/admin/restaurants/${restaurant.id}`, { ...body, ...extra });
const shown = async () => {
  const r = (await visitor('GET', '/restaurants')).data.find((x) => x.id === restaurant.id);
  return [r.fssai_licence, r.hygiene_rating, r.hygiene_checked_on];
};

test('an admin records the food licence and hygiene rating, which everyone can see', async () => {
  assert.deepEqual(await shown(), [null, null, null]);
  assert.equal((await save({ fssai_licence: '12345678901234', hygiene_rating: 'excellent', hygiene_checked_on: '2026-11-02' })).status, 204);
  assert.deepEqual(await shown(), ['12345678901234', 'excellent', '2026-11-02']);
  assert.equal((await visitor('GET', `/restaurants/${restaurant.id}`)).data.hygiene_rating, 'excellent');

  const future = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  for (const bad of [
    { fssai_licence: '1234567890123' }, { fssai_licence: '1234567890123x' }, { fssai_licence: 12345678901234 },
    { hygiene_rating: 'perfect', hygiene_checked_on: '2026-11-02' }, { hygiene_rating: 'good' },
    { hygiene_rating: 'good', hygiene_checked_on: '2026-02-30x' }, { hygiene_rating: 'good', hygiene_checked_on: future },
  ]) assert.equal((await save(bad)).status, 400, JSON.stringify(bad));
  assert.deepEqual(await shown(), ['12345678901234', 'excellent', '2026-11-02'], 'nothing changed');

  assert.equal((await save({ fssai_licence: '', hygiene_rating: '', hygiene_checked_on: '2026-11-02' })).status, 204);
  assert.deepEqual(await shown(), [null, null, null], 'cleared, and no date without a rating');
});
