import { query } from './db.js';
import { HttpError } from './errors.js';
import { text } from './input.js';
import { notifyUser } from './live.js';
import { readPhotos } from './menu.js';

/** Rating columns for a query whose restaurant table is aliased r. */
export const restaurantRating = `
  (SELECT round(avg(v.rating), 1)::float FROM reviews v WHERE v.restaurant_id = r.id) AS rating,
  (SELECT count(*)::int FROM reviews v WHERE v.restaurant_id = r.id) AS rating_count`;

/** Average star rating for the agent whose ID is the given SQL expression. */
export const agentRating = (id) => `
  (SELECT round(avg(v.agent_rating), 1)::float FROM reviews v JOIN orders ro ON ro.id = v.order_id WHERE ro.agent_id = ${id})`;

/** A dish's rating is shown once this many customers have rated it, so one early rating does not stand for the dish. */
export const MIN_DISH_RATINGS = 3;
/** Rating columns for a query on menu_items. `rating` is null below MIN_DISH_RATINGS; `rating_count` is always the real count. */
export const dishRating = `
  (SELECT CASE WHEN count(*) >= ${MIN_DISH_RATINGS} THEN round(avg(d.rating), 1)::float END FROM dish_ratings d WHERE d.menu_item_id = menu_items.id) AS rating,
  (SELECT count(*)::int FROM dish_ratings d WHERE d.menu_item_id = menu_items.id) AS rating_count`;

/** A restaurant's latest reviews, with only the customer's first name. */
export async function reviewsOf(restaurantId, { withHidden = false, withStarsOnly = false, limit = 100 }) {
  const { rows } = await query(
    `SELECT v.order_id AS id, v.rating, v.comment, v.photos, v.reply, v.is_hidden, v.created_at, v.edited_at, split_part(u.name, ' ', 1) AS customer,
       CASE WHEN u.profile_public AND u.status <> 'blocked' THEN u.id END AS customer_id
     FROM reviews v JOIN orders o ON o.id = v.order_id JOIN users u ON u.id = o.customer_id
     WHERE v.restaurant_id = $1 AND ($2 OR NOT v.is_hidden) AND ($3 OR v.comment <> '' OR cardinality(v.photos) > 0)
     ORDER BY v.created_at DESC LIMIT $4`,
    [restaurantId, withHidden, withStarsOnly, limit],
  );
  return rows;
}

/** Only an order that can be rated may have photos added, so uploads cannot fill the disk unnoticed. */
export async function requireRateable(order) {
  if (order.status !== 'delivered') throw new HttpError(409, 'You can rate an order after it is delivered.');
  const { rowCount } = await query('SELECT 1 FROM reviews WHERE order_id = $1', [order.id]);
  if (rowCount) throw new HttpError(409, 'You have already rated this order.');
}

/** What a customer can praise a delivery for, with a 4 or 5 star delivery rating. */
export const COMPLIMENTS = ['polite', 'on_time', 'careful', 'extra_mile'];

const isStars = (value) => Number.isInteger(value) && value >= 1 && value <= 5;

export async function saveReview(db, order, body) {
  const { rating, agentRating: stars = null } = body ?? {};
  const { dishes = [] } = body ?? {};
  const comment = text(body?.comment);
  if (!isStars(rating)) throw new HttpError(400, 'Rate the food from 1 to 5 stars.');
  if (stars !== null && (!order.agent_id || !isStars(stars))) throw new HttpError(400, 'Rate the delivery from 1 to 5 stars.');
  const { compliments = [] } = body;
  if (!Array.isArray(compliments) || !compliments.every((c) => COMPLIMENTS.includes(c)) || new Set(compliments).size !== compliments.length) throw new HttpError(400, 'Choose the compliments again.');
  if (compliments.length && !(stars >= 4)) throw new HttpError(400, 'Compliments go with a delivery rating of 4 or 5 stars.');
  if (comment.length > 500) throw new HttpError(400, 'Keep your review under 500 characters.');
  const photos = readPhotos(body.photos);
  if (!Array.isArray(dishes) || !dishes.every((d) => Number.isInteger(d?.id) && isStars(d.rating))) throw new HttpError(400, 'Rate each dish from 1 to 5 stars.');
  const { dishPhotos = [] } = body;
  if (!Array.isArray(dishPhotos) || !dishPhotos.every((d) => Number.isInteger(d?.id) && photos.includes(d.photo)) || new Set(dishPhotos.map((d) => d.photo)).size !== dishPhotos.length) {
    throw new HttpError(400, 'Choose one dish for each photo.');
  }
  if (order.status !== 'delivered') throw new HttpError(409, 'You can rate an order after it is delivered.');
  const { rowCount } = await db.query(
    `INSERT INTO reviews (order_id, restaurant_id, rating, agent_rating, comment, photos, agent_compliments)
     VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING`,
    [order.id, order.restaurant_id, rating, stars, comment, photos, COMPLIMENTS.filter((c) => compliments.includes(c))],
  );
  if (!rowCount) throw new HttpError(409, 'You have already rated this order.');
  // A dish that was not in the order, or has since left the menu, is ignored.
  for (const { id, rating: dishStars } of dishes) {
    await db.query(
      `INSERT INTO dish_ratings (menu_item_id, order_id, rating)
       SELECT DISTINCT menu_item_id, order_id, $3::int FROM order_items WHERE menu_item_id = $1 AND order_id = $2 ON CONFLICT DO NOTHING`,
      [id, order.id, dishStars],
    );
  }
  for (const { id, photo } of dishPhotos) {
    await db.query('INSERT INTO dish_photos (order_id, photo, menu_item_id) SELECT $2, $3, menu_item_id FROM order_items WHERE menu_item_id = $1 AND order_id = $2 LIMIT 1', [id, order.id, photo]);
  }
}

/** Photos customers took of a dish, newest first, for a query on menu_items. Hidden reviews' photos are left out. */
export const dishPhotos = `
  ARRAY(SELECT p.photo FROM dish_photos p JOIN reviews v ON v.order_id = p.order_id
    WHERE p.menu_item_id = menu_items.id AND NOT v.is_hidden ORDER BY v.created_at DESC, p.photo LIMIT 4) AS customer_photos`;

export const EDIT_HOURS = 24;

/** The customer changes their food stars and words, within a day of rating. Photos and other ratings stay. */
export async function editReview(db, order, body) {
  const { rating } = body ?? {};
  const comment = text(body?.comment);
  if (!isStars(rating)) throw new HttpError(400, 'Rate the food from 1 to 5 stars.');
  if (comment.length > 500) throw new HttpError(400, 'Keep your review under 500 characters.');
  const { rows: [review] } = await db.query('SELECT created_at > now() - make_interval(hours => $2) AS editable FROM reviews WHERE order_id = $1 FOR UPDATE', [order.id, EDIT_HOURS]);
  if (!review) throw new HttpError(404, 'You have not rated this order.');
  if (!review.editable) throw new HttpError(409, `A review can be changed for ${EDIT_HOURS} hours after you write it.`);
  await db.query('UPDATE reviews SET rating = $1, comment = $2, edited_at = now() WHERE order_id = $3', [rating, comment, order.id]);
}

export const REMIND_AFTER_MINUTES = 30;
/** Orders delivered within this many days and not rated are offered on the home page. */
const ASK_WITHIN_DAYS = 3;

/**
 * Reminds each customer once, half an hour after delivery, to rate an order they have not rated.
 * Only orders delivered in the last day, so the first run does not remind about old orders.
 */
export async function remindToRate() {
  const { rows } = await query(
    `UPDATE orders o SET rating_reminded_at = now() FROM restaurants r
     WHERE r.id = o.restaurant_id AND o.status = 'delivered' AND o.rating_reminded_at IS NULL
       AND o.delivered_at <= now() - make_interval(mins => $1) AND o.delivered_at > now() - interval '1 day'
       AND NOT EXISTS (SELECT 1 FROM reviews v WHERE v.order_id = o.id)
       AND EXISTS (SELECT 1 FROM users u WHERE u.id = o.customer_id AND u.deleted_at IS NULL)
     RETURNING o.id, o.customer_id, r.name`,
    [REMIND_AFTER_MINUTES],
  );
  for (const o of rows) {
    notifyUser(o.customer_id, { title: `How was your order from ${o.name}?`, body: 'Rate it in a tap. It helps other people choose, and the restaurant improve.', url: `/orders/${o.id}` });
  }
}

/** The customer's latest delivered order still waiting for a rating, or null. */
export async function orderToRate(customerId) {
  const { rows: [order] } = await query(
    `SELECT o.id, r.name AS restaurant_name FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
     WHERE o.customer_id = $1 AND o.status = 'delivered' AND o.delivered_at > now() - make_interval(days => $2)
       AND NOT EXISTS (SELECT 1 FROM reviews v WHERE v.order_id = o.id)
     ORDER BY o.delivered_at DESC LIMIT 1`,
    [customerId, ASK_WITHIN_DAYS],
  );
  return order ?? null;
}
