import { Router } from 'express';
import { query } from './db.js';
import { HttpError } from './errors.js';
import { isId } from './input.js';
import { notifyUser } from './live.js';
import { OPEN_NOW } from './schedule.js';

/** An alert nobody needed in this many days is dropped, so a restaurant that closed for good tells nobody months later. */
export const OPEN_ALERT_DAYS = 7;
const MAX_ALERTS = 20;

/** SQL: whether the customer `userId` (a parameter or column) waits to hear that `r` opens. */
export const HAS_OPEN_ALERT = (userId) => `EXISTS (SELECT 1 FROM open_alerts a WHERE a.restaurant_id = r.id AND a.user_id = ${userId})`;

// Mounted on /api/restaurants/:id/open-alert.
export const openAlertRoutes = Router({ mergeParams: true });
openAlertRoutes.use((req, res, next) => {
  if (!req.user) throw new HttpError(401, 'Please log in to continue.');
  if (req.user.role !== 'customer') throw new HttpError(403, 'Only customers can be told when a restaurant opens.');
  if (!isId(req.params.id)) throw new HttpError(404, 'Restaurant not found.');
  next();
});

openAlertRoutes.post('/', async (req, res) => {
  const { rows: [r] } = await query(`SELECT r.id, r.name, ${OPEN_NOW} AS is_open FROM restaurants r WHERE r.id = $1`, [req.params.id]);
  if (!r) throw new HttpError(404, 'Restaurant not found.');
  if (r.is_open) throw new HttpError(409, `${r.name} is open now.`);
  const { rows: [{ count }] } = await query('SELECT count(*)::int AS count FROM open_alerts WHERE user_id = $1 AND restaurant_id <> $2', [req.user.id, r.id]);
  if (count >= MAX_ALERTS) throw new HttpError(409, `You are waiting on ${MAX_ALERTS} restaurants already. Cancel one first.`);
  await query('INSERT INTO open_alerts (user_id, restaurant_id) VALUES ($1, $2) ON CONFLICT (user_id, restaurant_id) DO UPDATE SET created_at = now()', [req.user.id, r.id]);
  res.status(204).end();
});

openAlertRoutes.delete('/', async (req, res) => {
  await query('DELETE FROM open_alerts WHERE user_id = $1 AND restaurant_id = $2', [req.user.id, req.params.id]);
  res.status(204).end();
});

/** Tells each waiting customer once a restaurant takes orders again, and forgets old alerts. Each alert is told once. */
export async function tellOpenAlerts() {
  await query('DELETE FROM open_alerts WHERE created_at < now() - make_interval(days => $1)', [OPEN_ALERT_DAYS]);
  const { rows } = await query(
    `DELETE FROM open_alerts a USING restaurants r WHERE r.id = a.restaurant_id AND ${OPEN_NOW}
     RETURNING a.user_id, r.id, r.name`,
  );
  for (const alert of rows) {
    notifyUser(alert.user_id, { title: `${alert.name} is open now`, body: 'You asked us to tell you. Order while it is taking orders.', url: `/restaurants/${alert.id}` });
  }
  return rows.length;
}
