import { Router } from 'express';
import { query } from './db.js';
import { HttpError } from './errors.js';
import { cityName, isCity } from './geo.js';
import { text } from './input.js';
import { notifyChange } from './live.js';

export const PAUSE_HOURS = [1, 2, 3, 6];
const ACTIVE = 'SELECT city, reason, until FROM city_pauses WHERE until > now()';
const clock = (at) => new Date(at).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });

/**
 * Refuses a delivery from a restaurant (as the bill gives it, with its city) in a paused city, unless it is booked for after the pause ends.
 * Pickup orders are not checked: no agent rides for them.
 */
export async function refusePausedCity(db, restaurant, scheduledFor) {
  const { rows: [pause] } = await db.query(`${ACTIVE} AND city = $1`, [restaurant.city]);
  if (!pause || (scheduledFor && Date.parse(scheduledFor) >= pause.until.getTime())) return;
  throw new HttpError(409, `Deliveries in ${cityName(pause.city)} are paused until ${clock(pause.until)}: ${pause.reason}. You can pick up your order, or book a delivery for after that.`);
}

/** The pauses on now, for everyone: the home page shows the one for the customer's city. */
export const cityPauseRoutes = Router();
cityPauseRoutes.get('/', async (req, res) => res.json((await query(`${ACTIVE} ORDER BY city`)).rows));

// Mounted inside the admin routes, so only admins reach it.
export const adminCityPauseRoutes = Router();

adminCityPauseRoutes.put('/:city', async (req, res) => {
  if (!isCity(req.params.city)) throw new HttpError(404, 'Tomato is not in that city.');
  const reason = text(req.body?.reason);
  if (!reason || reason.length > 100) throw new HttpError(400, 'Give a reason of up to 100 characters, such as heavy rain.');
  if (!PAUSE_HOURS.includes(req.body?.hours)) throw new HttpError(400, `Pause for ${PAUSE_HOURS.join(', ')} hours.`);
  await query(
    `INSERT INTO city_pauses (city, reason, until, paused_by) VALUES ($1, $2, now() + make_interval(hours => $3), $4)
     ON CONFLICT (city) DO UPDATE SET reason = EXCLUDED.reason, until = EXCLUDED.until, paused_by = EXCLUDED.paused_by, created_at = now()`,
    [req.params.city, reason, req.body.hours, req.user.id],
  );
  notifyChange();
  res.status(204).end();
});

adminCityPauseRoutes.delete('/:city', async (req, res) => {
  await query('DELETE FROM city_pauses WHERE city = $1', [req.params.city]);
  notifyChange();
  res.status(204).end();
});
