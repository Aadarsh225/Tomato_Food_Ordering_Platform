import { Router } from 'express';
import { query } from './db.js';
import { HttpError } from './errors.js';
import { isId } from './input.js';
import { MENU_COLUMNS } from './menu.js';
import { restaurantRating } from './reviews.js';

export const restaurantRoutes = Router();

const columns = `r.id, r.name, r.cuisines, r.area, r.image, r.eta_minutes, r.cost_for_two, r.pure_veg, r.is_open, r.lat, r.lng, ${restaurantRating},
  (SELECT json_build_object('code', c.code, 'description', c.description, 'percent_off', c.percent_off, 'max_discount', c.max_discount)
   FROM coupons c WHERE c.restaurant_id = r.id AND c.is_active ORDER BY c.max_discount DESC, c.code LIMIT 1) AS offer`;

/** SQL that is true when every word in $1 appears in the given text. */
const hasAllWords = (text) => `NOT EXISTS (SELECT 1 FROM unnest($1::text[]) word WHERE position(word IN lower(${text})) = 0)`;

// ?q= matches restaurants directly or through a dish they serve. Dish names are
// returned only when the dish is the reason the restaurant matched.
restaurantRoutes.get('/', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 80).toLowerCase() : '';
  const words = q.split(/\s+/).filter(Boolean);
  const { rows } = await query(
    `SELECT * FROM (
       SELECT ${columns},
         CASE WHEN ${hasAllWords("concat_ws(' ', r.name, r.cuisines, r.area)")} THEN '{}'
         ELSE ARRAY(
           SELECT m.name FROM menu_items m
           WHERE m.restaurant_id = r.id AND m.is_available
             AND ${hasAllWords("concat_ws(' ', r.name, m.name, m.category)")}
           ORDER BY m.is_bestseller DESC, m.id
         ) END AS matched_dishes,
         ${hasAllWords("concat_ws(' ', r.name, r.cuisines, r.area)")} AS name_matches
       FROM restaurants r
     ) found
     WHERE name_matches OR cardinality(matched_dishes) > 0
     ORDER BY is_open DESC, name_matches DESC, id`,
    [words],
  );
  res.json(rows.map(({ name_matches, ...restaurant }) => restaurant));
});

// Menu sections that do not say what the food is.
const VAGUE = ['mains', 'main course', 'starters', 'sides', 'specials', 'combos', 'breakfast', 'drinks'];

/** Kinds of food being served now, with a picture. Each name finds its dishes when searched for. */
restaurantRoutes.get('/foods', async (req, res) => {
  const { rows } = await query(
    `SELECT name, image FROM (
       SELECT DISTINCT ON (lower(m.category)) m.category AS name, m.image, count(*) OVER (PARTITION BY lower(m.category)) AS dishes
       FROM menu_items m JOIN restaurants r ON r.id = m.restaurant_id
       WHERE m.is_available AND r.is_open AND m.image IS NOT NULL AND lower(m.category) <> ALL($1)
       ORDER BY lower(m.category), m.is_bestseller DESC, m.id
     ) foods ORDER BY dishes DESC, name LIMIT 12`,
    [VAGUE],
  );
  res.json(rows);
});

restaurantRoutes.get('/:id', async (req, res) => {
  if (!isId(req.params.id)) throw new HttpError(404, 'Restaurant not found.');
  const { rows } = await query(`SELECT ${columns} FROM restaurants r WHERE r.id = $1`, [req.params.id]);
  if (!rows[0]) throw new HttpError(404, 'Restaurant not found.');
  const menu = await query(
    `SELECT ${MENU_COLUMNS}
     FROM menu_items WHERE restaurant_id = $1 ORDER BY id`,
    [req.params.id],
  );
  // Only the first name is shown with a public review.
  const reviews = await query(
    `SELECT v.order_id AS id, v.rating, v.comment, v.created_at, split_part(u.name, ' ', 1) AS customer
     FROM reviews v JOIN orders o ON o.id = v.order_id JOIN users u ON u.id = o.customer_id
     WHERE v.restaurant_id = $1 AND v.comment <> '' ORDER BY v.created_at DESC LIMIT 10`,
    [req.params.id],
  );
  res.json({ ...rows[0], menu: menu.rows, reviews: reviews.rows });
});
