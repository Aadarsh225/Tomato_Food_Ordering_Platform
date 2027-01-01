import { Router } from 'express';
import { query } from './db.js';
import { stampsFor } from './stamps.js';
import { HttpError } from './errors.js';
import { isId } from './input.js';
import { DISH_TAGS, MENU_COLUMNS, PARTS_READY, SPECIAL_ID, STOCK_LEFT } from './menu.js';
import { DEAL } from './deals.js';
import { citySql } from './geo.js';
import { dishPhotos, dishRating, restaurantRating, reviewsOf } from './reviews.js';
import { ETA, HOURS, OPEN_NOW, PAUSED_UNTIL } from './schedule.js';
import { SPONSORED } from './sponsored.js';
import { HAS_OPEN_ALERT } from './open-alerts.js';

export const restaurantRoutes = Router();

// Veg mode is ?veg=1, or ?veg=egg when egg dishes are fine too. The egg choice goes into the SQL as a constant, so each
// query keeps its parameters: `$n` is true in veg mode, and vegOk says which dishes pass.
const inVegMode = (req) => req.query.veg === '1' || req.query.veg === 'egg';
const vegOk = (dish, req) => (req.query.veg === 'egg' ? `(${dish}.is_veg OR ${dish}.is_egg)` : `${dish}.is_veg`);

// is_open: taking orders now. taking_orders: the restaurant's own switch, so it can take bookings outside its hours.
// set_eta is the time the restaurant set, for the admin's form; eta_minutes is what customers see.
const columns = `r.id, r.name, r.cuisines, r.area, r.image, ${ETA}, r.eta_minutes AS set_eta, r.learned_from, ${PAUSED_UNTIL}, r.cost_for_two, r.pure_veg, ${OPEN_NOW} AS is_open, r.is_open AS taking_orders,
  ${HOURS}, r.packaging_fee, r.delivery_km, r.fssai_licence, r.hygiene_rating, to_char(r.hygiene_checked_on, 'YYYY-MM-DD') AS hygiene_checked_on, r.lat, r.lng, ${citySql('r.lat', 'r.lng')} AS city, ${restaurantRating},
  (SELECT json_build_object('code', c.code, 'description', c.description, 'percent_off', c.percent_off, 'max_discount', c.max_discount)
   FROM coupons c WHERE c.restaurant_id = r.id AND c.is_active ORDER BY c.max_discount DESC, c.code LIMIT 1) AS offer, ${DEAL}, ${SPONSORED}`;

const CUISINES = (table) => `regexp_split_to_array(lower(trim(${table}.cuisines)), '\\s*,\\s*')`;
/** SQL that is true when every word in $1 appears in the given text. */
const hasAllWords = (text) => `NOT EXISTS (SELECT 1 FROM unnest($1::text[]) word WHERE position(word IN lower(${text})) = 0)`;

// ?q= matches restaurants directly or through a dish they serve. Dish names are
// returned only when the dish is the reason the restaurant matched.
restaurantRoutes.get('/', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 80).toLowerCase() : '';
  const words = q.split(/\s+/).filter(Boolean);
  const veg = inVegMode(req);
  const { rows } = await query(
    `SELECT * FROM (
       SELECT ${columns},
         CASE WHEN ${hasAllWords("concat_ws(' ', r.name, r.cuisines, r.area)")} THEN '{}'
         ELSE ARRAY(
           SELECT m.name FROM menu_items m
           WHERE m.restaurant_id = r.id AND m.is_available AND (NOT $2 OR ${vegOk('m', req)})
             AND ${hasAllWords("concat_ws(' ', r.name, m.name, m.category)")}
           ORDER BY m.is_bestseller DESC, m.id
         ) END AS matched_dishes,
         ${hasAllWords("concat_ws(' ', r.name, r.cuisines, r.area)")} AS name_matches
       FROM restaurants r
     ) found
     WHERE (name_matches OR cardinality(matched_dishes) > 0) AND (NOT $2 OR EXISTS (SELECT 1 FROM menu_items v WHERE v.restaurant_id = found.id AND ${vegOk('v', req)} AND v.is_available))
     ORDER BY is_open DESC, name_matches DESC, id`,
    [words, veg],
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
       WHERE m.is_available AND ${OPEN_NOW} AND m.image IS NOT NULL AND lower(m.category) <> ALL($1) AND (NOT $2 OR ${vegOk('m', req)})
       ORDER BY lower(m.category), m.is_bestseller DESC, m.id
     ) foods ORDER BY dishes DESC, name LIMIT 12`,
    [VAGUE, inVegMode(req)],
  );
  res.json(rows);
});

/**
 * Restaurant ids for the personal home page rows; the page already has the restaurants. `because` is the kind
 * of food the customer has ordered most in the last 90 days, and who serves it.
 */
restaurantRoutes.get('/picks', async (req, res) => {
  const customerId = req.user?.role === 'customer' ? req.user.id : null;
  const [favourite, trending, fresh] = await Promise.all([
    customerId && query(
      `SELECT min(m.category) AS food FROM order_items i JOIN orders o ON o.id = i.order_id JOIN menu_items m ON m.id = i.menu_item_id
       WHERE o.customer_id = $1 AND o.status = 'delivered' AND o.delivered_at > now() - interval '90 days' AND lower(m.category) <> ALL($2)
       GROUP BY lower(m.category) ORDER BY sum(i.quantity) DESC, max(o.delivered_at) DESC LIMIT 1`,
      [customerId, VAGUE],
    ),
    query(
      `SELECT restaurant_id AS id FROM orders WHERE status = 'delivered' AND delivered_at > now() - interval '7 days'
       GROUP BY restaurant_id ORDER BY count(*) DESC, restaurant_id LIMIT 12`,
    ),
    // The restaurants Tomato opened with are not new, so only those added a day or more later count.
    query(
      `SELECT id FROM restaurants WHERE created_at > now() - interval '30 days'
         AND created_at > (SELECT min(created_at) FROM restaurants) + interval '1 day' ORDER BY created_at DESC LIMIT 12`,
    ),
  ]);
  const food = favourite?.rows[0]?.food;
  const because = food ? {
    food,
    ids: (await query('SELECT DISTINCT restaurant_id AS id FROM menu_items WHERE lower(category) = lower($1) AND is_available ORDER BY 1', [food])).rows.map((r) => r.id),
  } : null;
  res.json({ because, trending: trending.rows.map((r) => r.id), new: fresh.rows.map((r) => r.id) });
});

/**
 * What to show under the search box. With ?q=, the dishes, restaurants and cuisines whose names
 * contain it, those starting with it first. Without, the dishes ordered most in the last 30 days.
 * Searches are not stored.
 */
const tagsOf = (value) => (typeof value === 'string' && value ? value.split(',').filter((t) => DISH_TAGS.includes(t)) : []);

// Dishes from every restaurant that match ?q=. ?tags= keeps dishes with all of those tags; ?without= drops dishes
// that contain any of those. Open restaurants first, then the most ordered.
restaurantRoutes.get('/dishes', async (req, res) => {
  const words = (typeof req.query.q === 'string' ? req.query.q.slice(0, 80).toLowerCase() : '').split(/\s+/).filter(Boolean);
  if (!words.length) return res.json([]);
  const { rows } = await query(
    `SELECT menu_items.*, ${dishRating}, r.name AS restaurant_name, r.area AS restaurant_area, ${citySql('r.lat', 'r.lng')} AS city, ${ETA}, ${OPEN_NOW} AS is_open, r.is_open AS taking_orders
     FROM (SELECT ${MENU_COLUMNS}, restaurant_id FROM menu_items) menu_items JOIN restaurants r ON r.id = menu_items.restaurant_id
     WHERE menu_items.is_available AND menu_items.parts_ready AND ${hasAllWords("concat_ws(' ', menu_items.name, menu_items.category)")}
       AND (NOT $2 OR ${vegOk('menu_items', req)}) AND menu_items.tags @> $3::text[] AND NOT menu_items.tags && $4::text[]
     ORDER BY ${OPEN_NOW} DESC,
       (SELECT coalesce(sum(oi.quantity), 0) FROM order_items oi JOIN orders o ON o.id = oi.order_id
        WHERE oi.menu_item_id = menu_items.id AND o.status NOT IN ('cancelled', 'awaiting_payment') AND o.created_at > now() - interval '30 days') DESC,
       menu_items.is_bestseller DESC, menu_items.price, menu_items.id
     LIMIT 60`,
    [words, inVegMode(req), tagsOf(req.query.tags), tagsOf(req.query.without)],
  );
  res.json(rows);
});

restaurantRoutes.get('/suggest', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80).toLowerCase() : '';
  const veg = inVegMode(req);
  if (!q) {
    const { rows } = await query(
      `SELECT 'popular' AS kind, min(m.name) AS name FROM menu_items m
       LEFT JOIN (
         SELECT lower(i.name) AS dish, sum(i.quantity) AS ordered FROM order_items i JOIN orders o ON o.id = i.order_id
         WHERE o.status <> 'cancelled' AND o.created_at > now() - interval '30 days' GROUP BY 1
       ) recent ON recent.dish = lower(m.name)
       WHERE m.is_available AND (NOT $1 OR ${vegOk('m', req)})
       GROUP BY lower(m.name) ORDER BY max(coalesce(recent.ordered, 0)) DESC, bool_or(m.is_bestseller) DESC, 2 LIMIT 6`,
      [veg],
    );
    return res.json(rows);
  }
  const { rows } = await query(
    `SELECT kind, name, restaurant_id, image, detail FROM (
       SELECT 'restaurant' AS kind, r.name, r.id AS restaurant_id, r.image, r.area AS detail FROM restaurants r
       WHERE position($1 IN lower(r.name)) > 0
         AND (NOT $2 OR EXISTS (SELECT 1 FROM menu_items v WHERE v.restaurant_id = r.id AND ${vegOk('v', req)} AND v.is_available))
       UNION ALL
       SELECT 'cuisine', min(trim(c)), NULL, NULL, NULL FROM restaurants r, unnest(string_to_array(r.cuisines, ',')) c
       WHERE position($1 IN lower(trim(c))) > 0 GROUP BY lower(trim(c))
       UNION ALL
       SELECT 'dish', min(m.name), NULL, (array_agg(m.image ORDER BY m.is_bestseller DESC) FILTER (WHERE m.image IS NOT NULL))[1],
         CASE count(DISTINCT m.restaurant_id) WHEN 1 THEN min(r.name) ELSE count(DISTINCT m.restaurant_id) || ' restaurants' END
       FROM menu_items m JOIN restaurants r ON r.id = m.restaurant_id
       WHERE m.is_available AND (NOT $2 OR ${vegOk('m', req)}) AND position($1 IN lower(m.name)) > 0 GROUP BY lower(m.name)
     ) found
     ORDER BY position($1 IN lower(name)) = 1 DESC, length(name), name LIMIT 8`,
    [q, veg],
  );
  res.json(rows);
});

// "Complete your meal": popular dishes from menu sections not yet in the cart. Dishes with sizes are left out,
// so each one can be added with a single tap.
restaurantRoutes.get('/:id/suggestions', async (req, res) => {
  if (!isId(req.params.id)) throw new HttpError(404, 'Restaurant not found.');
  const inCart = String(req.query.items ?? '').split(',').filter(isId).slice(0, 30).map(Number);
  const { rows } = await query(
    `SELECT ${MENU_COLUMNS} FROM menu_items
     WHERE restaurant_id = $1 AND is_available AND ${PARTS_READY} AND coalesce(${STOCK_LEFT} > 0, true) AND (sizes IS NULL OR jsonb_array_length(sizes) = 0) AND id <> ALL($2::int[])
       AND lower(category) NOT IN (SELECT lower(c.category) FROM menu_items c WHERE c.id = ANY($2::int[]))
     ORDER BY (SELECT coalesce(sum(oi.quantity), 0) FROM order_items oi JOIN orders o ON o.id = oi.order_id
               WHERE oi.menu_item_id = menu_items.id AND o.status NOT IN ('cancelled', 'awaiting_payment') AND o.created_at > now() - interval '30 days') DESC,
       is_bestseller DESC, price, id
     LIMIT 4`,
    [req.params.id, inCart],
  );
  res.json(rows);
});

restaurantRoutes.get('/:id', async (req, res) => {
  if (!isId(req.params.id)) throw new HttpError(404, 'Restaurant not found.');
  const { rows } = await query(`SELECT ${columns}, r.faqs, r.min_order, ${HAS_OPEN_ALERT('$2::int')} AS open_alert, ${SPECIAL_ID} AS special_id FROM restaurants r WHERE r.id = $1`, [req.params.id, req.user?.role === 'customer' ? req.user.id : null]);
  if (!rows[0]) throw new HttpError(404, 'Restaurant not found.');
  const [menu, photos, similar, reviews, stamps] = await Promise.all([
    query(
      `SELECT ${MENU_COLUMNS}, ${dishRating}, ${dishPhotos},
         (SELECT coalesce(sum(oi.quantity), 0)::int FROM order_items oi JOIN orders o ON o.id = oi.order_id
          WHERE oi.menu_item_id = menu_items.id AND o.status NOT IN ('cancelled', 'awaiting_payment') AND o.created_at > now() - interval '30 days') AS ordered_recently
       -- Combos come first, and only while every dish in them can be ordered.
       FROM menu_items WHERE restaurant_id = $1 AND ${PARTS_READY} ORDER BY combo_of IS NULL, id`,
      [req.params.id],
    ),
    query(
      `SELECT photo FROM reviews v, unnest(v.photos) photo WHERE v.restaurant_id = $1 AND NOT v.is_hidden ORDER BY v.created_at DESC LIMIT 60`,
      [req.params.id],
    ),
    // Most cuisines in common first, then the closest price.
    query(
      `SELECT ${columns}, '{}'::text[] AS matched_dishes FROM restaurants r, restaurants here
       WHERE here.id = $1 AND r.id <> here.id
       ORDER BY cardinality(ARRAY(SELECT unnest(${CUISINES('r')}) INTERSECT SELECT unnest(${CUISINES('here')}))) DESC,
         abs(r.cost_for_two - here.cost_for_two), r.id LIMIT 4`,
      [req.params.id],
    ),
    reviewsOf(rows[0].id, { limit: 50 }),
    stampsFor({ query }, rows[0].id, req.user?.role === 'customer' ? req.user.id : null),
  ]);
  res.json({ ...rows[0], menu: menu.rows, reviews, photos: photos.rows.map((p) => p.photo), similar: similar.rows, stamps });
});
