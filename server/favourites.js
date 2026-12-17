import { Router } from 'express';
import { requireRole } from './auth.js';
import { query } from './db.js';
import { HttpError } from './errors.js';
import { isId } from './input.js';

export const favouriteRoutes = Router();
favouriteRoutes.use(requireRole('customer'));

favouriteRoutes.get('/', async (req, res) => {
  const { rows } = await query('SELECT restaurant_id FROM favourites WHERE user_id = $1', [req.user.id]);
  res.json(rows.map((row) => row.restaurant_id));
});

favouriteRoutes.put('/:id', async (req, res) => {
  const { rowCount } = isId(req.params.id) ? await query('SELECT 1 FROM restaurants WHERE id = $1', [req.params.id]) : { rowCount: 0 };
  if (!rowCount) throw new HttpError(404, 'Restaurant not found.');
  await query('INSERT INTO favourites (user_id, restaurant_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [req.user.id, req.params.id]);
  res.status(204).end();
});

favouriteRoutes.delete('/:id', async (req, res) => {
  if (isId(req.params.id)) await query('DELETE FROM favourites WHERE user_id = $1 AND restaurant_id = $2', [req.user.id, req.params.id]);
  res.status(204).end();
});
