import { Router } from 'express';
import { requireRole } from './auth.js';
import { query } from './db.js';
import { HttpError } from './errors.js';
import { isId } from './input.js';
import { flag } from './menu.js';

export const foodieRoutes = Router();

/** Foodie levels by number of reviews, highest first. */
const LEVELS = [[10, 'Super foodie'], [3, 'Big foodie'], [0, 'Foodie']];

// Shows only the first name, never contact details. A hidden profile is seen only by its owner.
foodieRoutes.get('/:id', async (req, res) => {
  const { rows: [person] } = isId(req.params.id) ? await query(
    `SELECT id, split_part(name, ' ', 1) AS name, created_at, profile_public FROM users
     WHERE id = $1 AND role = 'customer' AND status <> 'blocked' AND (profile_public OR id = $2)`,
    [req.params.id, req.user?.id ?? null],
  ) : { rows: [] };
  if (!person) throw new HttpError(404, 'This foodie profile is not available.');
  const { rows: reviews } = await query(
    `SELECT v.order_id AS id, v.rating, v.comment, v.photos, v.reply, v.created_at, r.id AS restaurant_id, r.name AS restaurant_name
     FROM reviews v JOIN orders o ON o.id = v.order_id JOIN restaurants r ON r.id = v.restaurant_id
     WHERE o.customer_id = $1 AND NOT v.is_hidden ORDER BY v.created_at DESC LIMIT 100`,
    [person.id],
  );
  const level = LEVELS.find(([min]) => reviews.length >= min)[1];
  res.json({ ...person, is_mine: person.id === req.user?.id, level, photo_count: reviews.reduce((n, v) => n + v.photos.length, 0), reviews });
});

foodieRoutes.put('/me', requireRole('customer'), async (req, res) => {
  await query('UPDATE users SET profile_public = $1 WHERE id = $2', [flag(req.body?.public, 'public'), req.user.id]);
  res.status(204).end();
});
