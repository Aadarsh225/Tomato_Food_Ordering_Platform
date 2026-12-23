import { Router } from 'express';
import { hashPassword, readAccount } from './auth.js';
import { query } from './db.js';
import { HttpError } from './errors.js';
import { isId } from './input.js';
import { notifyAccount } from './live.js';

// Kitchen staff work the orders, table bookings and the menu's sold-out switches. Money, settings and menu editing are the owner's.
const STAFF_MAY = [
  ['GET', /^\/(history|menu|bookings)?$/],
  ['POST', /^\/(orders|bookings)\//],
  ['PATCH', /^\/items\/\d+$/],
  ['PUT', /^\/(busy|pause)$/],
];
export const staffMayUse = (req) => STAFF_MAY.some(([method, path]) => req.method === method && path.test(req.path));

// Mounted inside the kitchen routes, for the owner only.
export const kitchenStaffRoutes = Router();

kitchenStaffRoutes.get('/', async (req, res) => {
  const { rows } = await query("SELECT id, name, email, phone, status, created_at FROM users WHERE restaurant_id = $1 AND role = 'restaurant' ORDER BY name", [req.restaurant.id]);
  res.json(rows);
});

/** The owner makes a staff login and gives the person its first password, which they should change. */
kitchenStaffRoutes.post('/', async (req, res) => {
  const user = readAccount(req.body);
  const { rows: [{ n }] } = await query('SELECT count(*)::int AS n FROM users WHERE restaurant_id = $1', [req.restaurant.id]);
  if (n >= 20) throw new HttpError(409, 'A restaurant can have up to 20 staff logins. Block one you no longer need.');
  const { rows: [created] } = await query(
    `INSERT INTO users (name, email, phone, password_hash, role, status, restaurant_id) VALUES ($1, $2, $3, $4, 'restaurant', 'active', $5)
     ON CONFLICT DO NOTHING RETURNING id`,
    [user.name, user.email, user.phone, await hashPassword(user.password), req.restaurant.id],
  );
  if (!created) throw new HttpError(409, 'An account with this email already exists.');
  res.status(201).json(created);
});

/** Blocks a staff login, logging it out everywhere, or lets it back in. Only this restaurant's staff. */
kitchenStaffRoutes.patch('/:id', async (req, res) => {
  const status = req.body?.status;
  if (!['active', 'blocked'].includes(status)) throw new HttpError(400, 'Choose active or blocked.');
  const { rowCount } = isId(req.params.id)
    ? await query('UPDATE users SET status = $1 WHERE id = $2 AND restaurant_id = $3', [status, req.params.id, req.restaurant.id])
    : { rowCount: 0 };
  if (!rowCount) throw new HttpError(404, 'Staff member not found.');
  if (status === 'blocked') await query('DELETE FROM sessions WHERE user_id = $1', [req.params.id]);
  notifyAccount(Number(req.params.id));
  res.status(204).end();
});
