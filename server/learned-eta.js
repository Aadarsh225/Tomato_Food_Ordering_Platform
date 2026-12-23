import { query } from './db.js';
import { notifyChange } from './live.js';

export const LEARN_FROM = 20;
export const LEARN_AT_LEAST = 5;
const EVERY_MS = 10 * 60_000;

/**
 * Sets each restaurant's delivery time from its recent orders: the middle time from order to door of its last
 * 20 delivered orders in 30 days, rounded to 5 minutes. Booked, takeaway and rescued orders are left out, as their
 * clocks start differently. With fewer than 5, the time the restaurant set is used.
 */
export async function learnDeliveryTimes() {
  const { rowCount } = await query(
    `WITH recent AS (
       SELECT o.restaurant_id, extract(epoch FROM o.delivered_at - p.at) / 60 AS minutes,
         row_number() OVER (PARTITION BY o.restaurant_id ORDER BY o.delivered_at DESC) AS n
       FROM orders o
       CROSS JOIN LATERAL (SELECT min(e.created_at) AS at FROM order_events e WHERE e.order_id = o.id AND e.status = 'placed') p
       WHERE o.status = 'delivered' AND NOT o.pickup AND o.scheduled_for IS NULL AND o.rescued_from IS NULL
         AND o.delivered_at > now() - interval '30 days' AND p.at IS NOT NULL
     ), learned AS (
       SELECT restaurant_id, percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes) AS median, count(*)::int AS orders
       FROM recent WHERE n <= $1 GROUP BY restaurant_id HAVING count(*) >= $2
     ), wanted AS (
       -- greatest() skips NULL, so a restaurant without enough orders must be kept NULL here, not turned into 10.
       SELECT r.id, CASE WHEN l.median IS NOT NULL THEN least(120, greatest(10, round(l.median / 5) * 5))::int END AS eta, l.orders
       FROM restaurants r LEFT JOIN learned l ON l.restaurant_id = r.id
     )
     UPDATE restaurants r SET learned_eta = w.eta, learned_from = w.orders FROM wanted w
     WHERE w.id = r.id AND (r.learned_eta IS DISTINCT FROM w.eta OR r.learned_from IS DISTINCT FROM w.orders)`,
    [LEARN_FROM, LEARN_AT_LEAST],
  );
  if (rowCount) notifyChange();
}

let last = 0;
/** For the background loop: at most once every 10 minutes. */
export async function learnNow() {
  if (Date.now() - last < EVERY_MS) return;
  last = Date.now();
  await learnDeliveryTimes();
}
