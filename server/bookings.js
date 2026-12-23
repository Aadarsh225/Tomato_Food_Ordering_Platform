import { randomInt } from 'node:crypto';
import { Router } from 'express';
import { requireRole } from './auth.js';
import { query } from './db.js';
import { HttpError } from './errors.js';
import { isId, readInt, readText } from './input.js';
import { kitchenPeople } from './notify.js';
import { notifyChange, notifyUser } from './live.js';
import { CLOSED_DATES, readTableSlot, tableSlots } from './schedule.js';

export const bookingRoutes = Router();
const COLUMNS = 'b.id, b.starts_at, b.guests, b.note, b.code, b.status, b.created_at';
const when = (startsAt) => new Date(startsAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

async function findRestaurant(id) {
  const { rows: [restaurant] } = isId(id) ? await query(`SELECT id, name, owner_id, is_open, opens_at, closes_at, ${CLOSED_DATES} FROM restaurants r WHERE id = $1`, [id]) : { rows: [] };
  if (!restaurant) throw new HttpError(404, 'Restaurant not found.');
  return restaurant;
}

bookingRoutes.get('/slots', async (req, res) => {
  res.json(tableSlots(await findRestaurant(req.query.restaurantId)));
});

bookingRoutes.use(requireRole('customer'));

bookingRoutes.get('/', async (req, res) => {
  const { rows } = await query(
    `SELECT ${COLUMNS}, r.id AS restaurant_id, r.name AS restaurant_name, r.area AS restaurant_area
     FROM table_bookings b JOIN restaurants r ON r.id = b.restaurant_id
     WHERE b.customer_id = $1 ORDER BY b.starts_at < now(), abs(extract(epoch FROM b.starts_at - now())) LIMIT 100`,
    [req.user.id],
  );
  res.json(rows);
});

bookingRoutes.post('/', async (req, res) => {
  const body = req.body ?? {};
  const restaurant = await findRestaurant(body.restaurantId);
  if (!restaurant.is_open) throw new HttpError(409, `${restaurant.name} is not taking bookings right now.`);
  const startsAt = readTableSlot(body.startsAt, restaurant);
  const guests = readInt(body.guests, 'Guests', 1, 20);
  const note = readText(body.note, 'a note', 0, 150);
  const { rows: [booking] } = await query(
    `INSERT INTO table_bookings (customer_id, restaurant_id, starts_at, guests, note, code) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT DO NOTHING RETURNING id`,
    [req.user.id, restaurant.id, startsAt, guests, note, String(randomInt(1_000_000)).padStart(6, '0')],
  );
  if (!booking) throw new HttpError(409, 'You already have a booking here at this time.');
  notifyChange(req.user.id);
  for (const id of await kitchenPeople(restaurant.id)) notifyUser(id, { title: 'New table booking', body: `${guests} ${guests === 1 ? 'guest' : 'guests'}, ${when(startsAt)}`, url: '/kitchen/bookings' });
  res.status(201).json(booking);
});

bookingRoutes.post('/:id/cancel', async (req, res) => {
  const { rows: [booking] } = isId(req.params.id) ? await query(
    `UPDATE table_bookings b SET status = 'cancelled' FROM restaurants r
     WHERE b.id = $1 AND b.customer_id = $2 AND b.status IN ('requested', 'confirmed') AND b.starts_at > now() AND r.id = b.restaurant_id
     RETURNING b.starts_at, b.guests, b.restaurant_id`,
    [req.params.id, req.user.id],
  ) : { rows: [] };
  if (!booking) throw new HttpError(409, 'This booking can no longer be cancelled.');
  notifyChange(req.user.id);
  for (const id of await kitchenPeople(booking.restaurant_id)) notifyUser(id, { title: 'A table booking was cancelled', body: `${booking.guests} ${booking.guests === 1 ? 'guest' : 'guests'}, ${when(booking.starts_at)}`, url: '/kitchen/bookings' });
  res.status(204).end();
});

/** Bookings from three hours ago onwards, for the restaurant set by the kitchen routes. */
export async function kitchenBookings(req, res) {
  const { rows } = await query(
    `SELECT ${COLUMNS}, split_part(c.name, ' ', 1) AS customer_name
     FROM table_bookings b JOIN users c ON c.id = b.customer_id
     WHERE b.restaurant_id = $1 AND b.starts_at > now() - interval '3 hours' ORDER BY b.starts_at, b.id LIMIT 200`,
    [req.restaurant.id],
  );
  res.json(rows);
}

/** Confirms or declines a booking that is still waiting and has not started. */
export async function answerBooking(req, res) {
  const status = { confirm: 'confirmed', decline: 'declined' }[req.params.answer];
  if (!status || !isId(req.params.id)) throw new HttpError(404, 'Booking not found.');
  const { rows: [booking] } = await query(
    `UPDATE table_bookings SET status = $1 WHERE id = $2 AND restaurant_id = $3 AND status = 'requested' AND starts_at > now()
     RETURNING customer_id, starts_at`,
    [status, req.params.id, req.restaurant.id],
  );
  if (!booking) throw new HttpError(409, 'This booking has already been answered or cancelled. The list is now up to date.');
  notifyChange(booking.customer_id);
  notifyUser(booking.customer_id, {
    title: status === 'confirmed' ? `${req.restaurant.name} confirmed your table` : `${req.restaurant.name} cannot take your booking`,
    body: when(booking.starts_at),
    url: '/dining',
  });
  res.status(204).end();
}
