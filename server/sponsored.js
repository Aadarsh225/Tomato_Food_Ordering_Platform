import { Router } from 'express';
import { query, transaction } from './db.js';
import { HttpError } from './errors.js';
import { citySql } from './geo.js';
import { isId } from './input.js';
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

// Mounted inside the kitchen routes, which set req.restaurant.
export const kitchenSponsorRoutes = Router();

kitchenSponsorRoutes.get('/', async (req, res) => {
  const [weeks, { rows }] = await Promise.all([
    comingMondays(),
    query(`SELECT ${COLUMNS} FROM sponsorships s WHERE s.restaurant_id = $1 AND s.week >= ${THIS_MONDAY} - 28 ORDER BY s.week DESC`, [req.restaurant.id]),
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
    `SELECT ${COLUMNS}, r.id AS restaurant_id, r.name AS restaurant, ${citySql('r.lat', 'r.lng')} AS city
     FROM sponsorships s JOIN restaurants r ON r.id = s.restaurant_id
     WHERE s.week >= ${THIS_MONDAY} ORDER BY s.status = 'pending' DESC, s.week, s.requested_at`,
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
