import { HttpError } from './errors.js';
import { text } from './input.js';

/** Rating columns for a query whose restaurant table is aliased r. */
export const restaurantRating = `
  (SELECT round(avg(v.rating), 1)::float FROM reviews v WHERE v.restaurant_id = r.id) AS rating,
  (SELECT count(*)::int FROM reviews v WHERE v.restaurant_id = r.id) AS rating_count`;

/** Average star rating for the agent whose ID is the given SQL expression. */
export const agentRating = (id) => `
  (SELECT round(avg(v.agent_rating), 1)::float FROM reviews v JOIN orders ro ON ro.id = v.order_id WHERE ro.agent_id = ${id})`;

const isStars = (value) => Number.isInteger(value) && value >= 1 && value <= 5;

export async function saveReview(db, order, body) {
  const { rating, agentRating: stars = null } = body ?? {};
  const comment = text(body?.comment);
  if (!isStars(rating)) throw new HttpError(400, 'Rate the food from 1 to 5 stars.');
  if (stars !== null && (!order.agent_id || !isStars(stars))) throw new HttpError(400, 'Rate the delivery from 1 to 5 stars.');
  if (comment.length > 500) throw new HttpError(400, 'Keep your review under 500 characters.');
  if (order.status !== 'delivered') throw new HttpError(409, 'You can rate an order after it is delivered.');
  const { rowCount } = await db.query(
    `INSERT INTO reviews (order_id, restaurant_id, rating, agent_rating, comment)
     VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
    [order.id, order.restaurant_id, rating, stars, comment],
  );
  if (!rowCount) throw new HttpError(409, 'You have already rated this order.');
}
