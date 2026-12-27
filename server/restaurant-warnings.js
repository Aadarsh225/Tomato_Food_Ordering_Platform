import { Router } from 'express';
import { ABOUT_DISHES } from './complaints.js';
import { query } from './db.js';
import { HttpError } from './errors.js';
import { isId, readText } from './input.js';
import { REJECT_REASONS } from './order-actions.js';

export const WARNING_DAYS = 30;
/** Fewer orders than this say too little to judge a restaurant by. */
export const WARNING_MIN_ORDERS = 10;
/** A wait at the counter this long, from the agent saying they are there to pickup, counts against the restaurant. */
export const AGENT_WAIT_MINUTES = 10;
/** Each warning shows once its share of the restaurant's orders reaches the limit. */
export const WARNINGS = {
  rejected: { limit: 0.1, says: (n, of) => `Rejected ${n} of ${of} orders` },
  ran_out: { limit: 0.1, says: (n, of) => `A dish ran out in ${n} of ${of} orders` },
  complaints: { limit: 0.05, says: (n, of) => `Customers complained about the food in ${n} of ${of} orders` },
  agents_waited: { limit: 0.2, says: (n, of) => `Delivery agents waited ${AGENT_WAIT_MINUTES} minutes or more at the counter in ${n} of ${of} orders` },
};

/** The warnings for every restaurant in the last 30 days, leaving out those an admin dismissed in that time. */
export async function restaurantWarnings() {
  const { rows } = await query(
    `SELECT r.id, r.name, count(o.id)::int AS orders,
       count(o.id) FILTER (WHERE o.status = 'cancelled' AND o.cancel_reason = ANY($2))::int AS rejected,
       count(o.id) FILTER (WHERE EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = o.id AND i.ran_out IS NOT NULL))::int AS ran_out,
       count(o.id) FILTER (WHERE EXISTS (SELECT 1 FROM support_requests s WHERE s.order_id = o.id AND s.problem = ANY($3)))::int AS complaints,
       count(o.id) FILTER (WHERE EXISTS (SELECT 1 FROM order_events e WHERE e.order_id = o.id AND e.status = 'picked_up'
         AND e.created_at >= o.agent_arrived_at + make_interval(mins => $5)))::int AS agents_waited,
       coalesce((SELECT array_agg(DISTINCT d.kind) FROM restaurant_warning_dismissals d
         WHERE d.restaurant_id = r.id AND d.created_at > now() - make_interval(days => $1)), '{}') AS dismissed
     FROM restaurants r
     JOIN orders o ON o.restaurant_id = r.id AND o.status <> 'awaiting_payment' AND o.created_at > now() - make_interval(days => $1)
     GROUP BY r.id HAVING count(o.id) >= $4 ORDER BY r.name`,
    [WARNING_DAYS, REJECT_REASONS, ABOUT_DISHES, WARNING_MIN_ORDERS, AGENT_WAIT_MINUTES],
  );
  return rows.flatMap((r) => Object.entries(WARNINGS)
    .filter(([kind, w]) => r[kind] >= r.orders * w.limit && !r.dismissed.includes(kind))
    .map(([kind, w]) => ({
      restaurant_id: r.id, restaurant: r.name, kind, count: r[kind], orders: r.orders,
      text: `${w.says(r[kind], r.orders)} (${Math.round((100 * r[kind]) / r.orders)}%) in the last ${WARNING_DAYS} days.`,
    })));
}

// Mounted on /api/admin/restaurant-warnings, for admins only.
export const restaurantWarningRoutes = Router();

restaurantWarningRoutes.get('/', async (req, res) => res.json(await restaurantWarnings()));

/** Hides a warning for 30 days, with a note saying why, for example that the admin spoke to the owner. */
restaurantWarningRoutes.post('/:id/dismiss', async (req, res) => {
  if (!isId(req.params.id)) throw new HttpError(404, 'Restaurant not found.');
  const kind = req.body?.kind;
  if (!Object.hasOwn(WARNINGS, kind)) throw new HttpError(400, 'Choose which warning to dismiss.');
  const note = readText(req.body?.note, 'a note', 3, 300);
  const { rowCount } = await query(
    'INSERT INTO restaurant_warning_dismissals (restaurant_id, kind, note, dismissed_by) SELECT id, $2, $3, $4 FROM restaurants WHERE id = $1',
    [req.params.id, kind, note, req.user.id],
  );
  if (!rowCount) throw new HttpError(404, 'Restaurant not found.');
  res.status(201).json({ ok: true });
});
