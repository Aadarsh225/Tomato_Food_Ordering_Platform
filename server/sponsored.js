import { Router } from 'express';
import { query, transaction } from './db.js';
import { HttpError } from './errors.js';
import { citySql } from './geo.js';
import { isId } from './input.js';
import { createLimiter } from './limiter.js';
import { notifyChange, notifyUser } from './live.js';

export const SPONSOR_FEE = 1499;
/** Restaurants featured at once in one city, so the top of the home page stays useful. */
export const SPONSOR_SLOTS = 3;
const WEEKS_AHEAD = 4;
const THIS_MONDAY = "date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata')::date";
/** True when restaurant `r` is featured this week. */
export const SPONSORED = `EXISTS (SELECT 1 FROM sponsorships s WHERE s.restaurant_id = r.id AND s.status = 'approved' AND s.week = ${THIS_MONDAY}) AS sponsored`;
/** Approved fees for weeks starting in a date range, to take off a payout. */
export const SPONSOR_FEES = (restaurant, from, to) => `(SELECT coalesce(sum(s.fee), 0)::int FROM sponsorships s WHERE s.restaurant_id = ${restaurant} AND s.status = 'approved' AND s.week BETWEEN ${from} AND ${to})`;

const comingMondays = async () => (await query(
  `SELECT to_char(${THIS_MONDAY} + 7 * n, 'YYYY-MM-DD') AS week FROM generate_series(1, $1) n`, [WEEKS_AHEAD],
)).rows.map((r) => r.week);
const COLUMNS = "s.id, to_char(s.week, 'YYYY-MM-DD') AS week, s.fee, s.status, s.requested_at, s.decided_at";
// Orders count when the customer tapped the sponsored card that week before ordering from the restaurant, and the order went ahead.
const FROM_SPONSOR = `o.restaurant_id = s.restaurant_id AND o.status NOT IN ('cancelled', 'awaiting_payment')
  AND o.created_at < (s.week + 7)::timestamp AT TIME ZONE 'Asia/Kolkata'
  AND EXISTS (SELECT 1 FROM sponsor_events t WHERE t.sponsorship_id = s.id AND t.kind = 'tap' AND t.viewer = 'u:' || o.customer_id AND t.created_at <= o.created_at)`;
const RESULTS = `CASE WHEN s.status = 'approved' THEN json_build_object(
  'views', (SELECT count(*) FROM sponsor_events e WHERE e.sponsorship_id = s.id AND e.kind = 'view'),
  'taps', (SELECT count(*) FROM sponsor_events e WHERE e.sponsorship_id = s.id AND e.kind = 'tap'),
  'orders', (SELECT count(*) FROM orders o WHERE ${FROM_SPONSOR}),
  'sales', (SELECT coalesce(sum(o.subtotal), 0) FROM orders o WHERE ${FROM_SPONSOR})) END AS results`;

// Mounted inside the kitchen routes, which set req.restaurant.
export const kitchenSponsorRoutes = Router();

kitchenSponsorRoutes.get('/', async (req, res) => {
  const [weeks, { rows }] = await Promise.all([
    comingMondays(),
    query(`SELECT ${COLUMNS}, ${RESULTS} FROM sponsorships s WHERE s.restaurant_id = $1 AND s.week >= ${THIS_MONDAY} - 56 ORDER BY s.week DESC`, [req.restaurant.id]),
  ]);
  res.json({ fee: SPONSOR_FEE, weeks, requests: rows });
});

kitchenSponsorRoutes.post('/', async (req, res) => {
  const week = req.body?.week;
  if (!(await comingMondays()).includes(week)) throw new HttpError(400, `Choose one of the next ${WEEKS_AHEAD} weeks.`);
  const { rows: [made] } = await query(
    `INSERT INTO sponsorships (restaurant_id, week, fee) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING ${COLUMNS.replaceAll('s.', '')}`,
    [req.restaurant.id, week, SPONSOR_FEE],
  );
  if (!made) throw new HttpError(409, 'You have already asked for this week.');
  res.status(201).json(made);
});

// Mounted inside the admin routes, which already require the admin role.
export const adminSponsorRoutes = Router();

adminSponsorRoutes.get('/', async (req, res) => {
  const { rows } = await query(
    `SELECT ${COLUMNS}, ${RESULTS}, r.id AS restaurant_id, r.name AS restaurant, ${citySql('r.lat', 'r.lng')} AS city
     FROM sponsorships s JOIN restaurants r ON r.id = s.restaurant_id
     WHERE s.week >= ${THIS_MONDAY} - 56 AND (s.week >= ${THIS_MONDAY} OR s.status = 'approved')
     ORDER BY s.status = 'pending' DESC, s.week DESC, s.requested_at`,
  );
  res.json({ slots: SPONSOR_SLOTS, requests: rows });
});

adminSponsorRoutes.post('/:id', async (req, res) => {
  if (!isId(req.params.id) || typeof req.body?.approve !== 'boolean') throw new HttpError(400, 'Approve or decline the request.');
  const approve = req.body.approve;
  const done = await transaction(async (db) => {
    const { rows: [s] } = await db.query(
      `SELECT s.*, to_char(s.week, 'FMDD Mon') AS week_text, s.week >= ${THIS_MONDAY} AS coming, r.name, r.owner_id, ${citySql('r.lat', 'r.lng')} AS city
       FROM sponsorships s JOIN restaurants r ON r.id = s.restaurant_id WHERE s.id = $1 FOR UPDATE OF s`, [req.params.id],
    );
    if (!s) throw new HttpError(404, 'Request not found.');
    if (s.status !== 'pending') throw new HttpError(409, 'This request was already answered.');
    if (!s.coming) throw new HttpError(409, 'This week has already passed.');
    if (approve) {
      // One approval at a time per week, so two admins approving at once cannot go over the limit.
      await db.query("SELECT pg_advisory_xact_lock(67, $1::date - DATE '2000-01-01')", [s.week]);
      const { rows: [{ n }] } = await db.query(
        `SELECT count(*)::int AS n FROM sponsorships s JOIN restaurants r ON r.id = s.restaurant_id
         WHERE s.week = $1 AND s.status = 'approved' AND ${citySql('r.lat', 'r.lng')} IS NOT DISTINCT FROM $2`, [s.week, s.city],
      );
      if (n >= SPONSOR_SLOTS) throw new HttpError(409, `This city already has ${SPONSOR_SLOTS} sponsored restaurants that week.`);
    }
    await db.query('UPDATE sponsorships SET status = $1, decided_at = now(), decided_by = $2 WHERE id = $3', [approve ? 'approved' : 'declined', req.user.id, s.id]);
    return s;
  });
  const week = done.week_text;
  if (done.owner_id) {
    notifyUser(done.owner_id, approve
      ? { title: 'You will be featured on Tomato', body: `${done.name} appears at the top of the home page from ${week}. ₹${done.fee} comes off that week's payout.`, url: '/kitchen/payouts' }
      : { title: 'Your sponsored week was not approved', body: `${done.name} will not be featured from ${week}. Nothing is charged.`, url: '/kitchen/payouts' });
  }
  notifyChange();
  res.status(204).end();
});

// Mounted in the public restaurant routes: the home page reports what was shown and tapped.
export const sponsorEventRoutes = Router();
const events = createLimiter(120, 60_000);

/** { kind: 'view' | 'tap', restaurantIds, visitor }. Counted once per person, so reloading the page does not add up. */
sponsorEventRoutes.post('/', async (req, res) => {
  const { kind, restaurantIds, visitor } = req.body ?? {};
  const viewer = req.user ? `u:${req.user.id}` : typeof visitor === 'string' && /^[\w-]{16,64}$/.test(visitor) ? `v:${visitor}` : null;
  if (!['view', 'tap'].includes(kind) || !Array.isArray(restaurantIds) || restaurantIds.length > 20 || !restaurantIds.every(isId) || !viewer) {
    throw new HttpError(400, 'Not a sponsored card.');
  }
  if (events.isReached(req.ip)) throw new HttpError(429, 'Too many requests.');
  events.add(req.ip);
  await query(
    `INSERT INTO sponsor_events (sponsorship_id, kind, viewer)
     SELECT s.id, $1, $2 FROM sponsorships s WHERE s.restaurant_id = ANY($3::int[]) AND s.status = 'approved' AND s.week = ${THIS_MONDAY}
     ON CONFLICT DO NOTHING`,
    [kind, viewer, restaurantIds.map(Number)],
  );
  res.status(204).end();
});
