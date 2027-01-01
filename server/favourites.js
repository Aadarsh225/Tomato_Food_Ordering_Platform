import { Router } from 'express';
import { requireRole } from './auth.js';
import { query } from './db.js';
import { HttpError } from './errors.js';
import { isId } from './input.js';
import { citySql } from './geo.js';
import { MENU_COLUMNS } from './menu.js';
import { dishRating } from './reviews.js';
import { ETA, OPEN_NOW } from './schedule.js';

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

/** Restaurants the customer has hidden from their home page. They still show when searched for by name. */
favouriteRoutes.get('/hidden', async (req, res) => {
  const { rows } = await query(
    'SELECT r.id, r.name, r.area FROM hidden_restaurants h JOIN restaurants r ON r.id = h.restaurant_id WHERE h.user_id = $1 ORDER BY h.created_at DESC',
    [req.user.id],
  );
  res.json(rows);
});

favouriteRoutes.put('/hidden/:id', async (req, res) => {
  const { rowCount } = isId(req.params.id) ? await query('SELECT 1 FROM restaurants WHERE id = $1', [req.params.id]) : { rowCount: 0 };
  if (!rowCount) throw new HttpError(404, 'Restaurant not found.');
  await query('INSERT INTO hidden_restaurants (user_id, restaurant_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [req.user.id, req.params.id]);
  res.status(204).end();
});

favouriteRoutes.delete('/hidden/:id', async (req, res) => {
  if (isId(req.params.id)) await query('DELETE FROM hidden_restaurants WHERE user_id = $1 AND restaurant_id = $2', [req.user.id, req.params.id]);
  res.status(204).end();
});

export const MAX_FAVOURITE_DISHES = 50;

/** The customer's favourite dishes, newest first, shaped like dish search results so they can be added to the cart. */
favouriteRoutes.get('/dishes', async (req, res) => {
  const { rows } = await query(
    `SELECT menu_items.*, ${dishRating}, r.name AS restaurant_name, r.area AS restaurant_area, ${citySql('r.lat', 'r.lng')} AS city, ${ETA}, ${OPEN_NOW} AS is_open, r.is_open AS taking_orders
     FROM favourite_dishes f JOIN (SELECT ${MENU_COLUMNS}, restaurant_id FROM menu_items) menu_items ON menu_items.id = f.menu_item_id
       JOIN restaurants r ON r.id = menu_items.restaurant_id
     WHERE f.user_id = $1 ORDER BY f.created_at DESC`,
    [req.user.id],
  );
  res.json(rows);
});

favouriteRoutes.put('/dishes/:id', async (req, res) => {
  const { rowCount } = isId(req.params.id) ? await query('SELECT 1 FROM menu_items WHERE id = $1', [req.params.id]) : { rowCount: 0 };
  if (!rowCount) throw new HttpError(404, 'Dish not found.');
  // Counted in the insert, so two taps at once cannot pass the limit together.
  const { rowCount: saved } = await query(
    `INSERT INTO favourite_dishes (user_id, menu_item_id) SELECT $1, $2
     WHERE EXISTS (SELECT 1 FROM favourite_dishes WHERE user_id = $1 AND menu_item_id = $2) OR (SELECT count(*) FROM favourite_dishes WHERE user_id = $1) < $3
     ON CONFLICT DO NOTHING`,
    [req.user.id, req.params.id, MAX_FAVOURITE_DISHES],
  );
  if (!saved) {
    const { rowCount: already } = await query('SELECT 1 FROM favourite_dishes WHERE user_id = $1 AND menu_item_id = $2', [req.user.id, req.params.id]);
    if (!already) throw new HttpError(409, `You can keep up to ${MAX_FAVOURITE_DISHES} favourite dishes. Remove one first.`);
  }
  res.status(204).end();
});

/** A customer asks to hear when a sold-out dish is back. Only for a dish that is sold out now. */
favouriteRoutes.put('/alerts/:id', async (req, res) => {
  const { rows: [dish] } = isId(req.params.id) ? await query('SELECT is_available FROM menu_items WHERE id = $1', [req.params.id]) : { rows: [] };
  if (!dish) throw new HttpError(404, 'Dish not found.');
  if (dish.is_available) throw new HttpError(409, 'This dish is not sold out.');
  await query('INSERT INTO dish_alerts (user_id, menu_item_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [req.user.id, req.params.id]);
  res.status(204).end();
});

favouriteRoutes.delete('/alerts/:id', async (req, res) => {
  if (isId(req.params.id)) await query('DELETE FROM dish_alerts WHERE user_id = $1 AND menu_item_id = $2', [req.user.id, req.params.id]);
  res.status(204).end();
});

favouriteRoutes.get('/alerts', async (req, res) => {
  const { rows } = await query('SELECT menu_item_id FROM dish_alerts WHERE user_id = $1', [req.user.id]);
  res.json(rows.map((r) => r.menu_item_id));
});

favouriteRoutes.delete('/dishes/:id', async (req, res) => {
  if (isId(req.params.id)) await query('DELETE FROM favourite_dishes WHERE user_id = $1 AND menu_item_id = $2', [req.user.id, req.params.id]);
  res.status(204).end();
});
