import { Router } from 'express';
import { query } from './db.js';
import { HttpError } from './errors.js';
import { notifyChange } from './live.js';
import { flag } from './menu.js';
import { ACTIVE } from './order-actions.js';

// Mounted inside the admin routes, which already require the admin role.
export const adminDashboardRoutes = Router();

// Sales are the totals of delivered orders without what goes to the agent (tips, late night and rain fees), counted on the day of delivery in India.
const DAY = "(o.delivered_at AT TIME ZONE 'Asia/Kolkata')::date";
const TODAY = "(now() AT TIME ZONE 'Asia/Kolkata')::date";
const IN_RANGE = `o.status = 'delivered' AND ${DAY} > ${TODAY} - $1::int`;

adminDashboardRoutes.get('/', async (req, res) => {
  const days = Number(req.query.days ?? 7);
  if (![7, 30].includes(days)) throw new HttpError(400, 'Choose 7 or 30 days.');
  const [daily, now, restaurants, dishes] = await Promise.all([
    query(
      `SELECT to_char(d.day, 'YYYY-MM-DD') AS day, coalesce(sum(o.total + o.wallet_used - o.tip - o.agent_bonus - o.items_refund), 0)::int AS sales, count(o.id)::int AS orders
       FROM generate_series(${TODAY} - ($1::int - 1), ${TODAY}, interval '1 day') AS d(day)
       LEFT JOIN orders o ON o.status = 'delivered' AND ${DAY} = d.day::date
       GROUP BY d.day ORDER BY d.day`,
      [days],
    ),
    query(
      `SELECT
         (SELECT count(*)::int FROM orders WHERE status = ANY($1)) AS active_orders,
         (SELECT count(*)::int FROM orders WHERE status = 'placed') AS new_orders,
         (SELECT count(*)::int FROM users WHERE role = 'agent' AND status = 'active' AND is_online) AS online_agents,
         (SELECT count(*)::int FROM support_requests WHERE is_open) AS open_requests,
         (SELECT count(*)::int FROM users WHERE role = 'agent' AND status = 'pending') AS pending_agents,
         (SELECT rain_fee_on FROM settings) AS rain_fee_on`,
      [ACTIVE],
    ),
    query(
      `SELECT r.id, r.name, sum(o.total + o.wallet_used - o.tip - o.agent_bonus - o.items_refund)::int AS sales, count(*)::int AS orders
       FROM orders o JOIN restaurants r ON r.id = o.restaurant_id WHERE ${IN_RANGE}
       GROUP BY r.id ORDER BY sales DESC, r.name LIMIT 5`,
      [days],
    ),
    query(
      `SELECT i.name, r.name AS restaurant_name, sum(i.quantity)::int AS quantity
       FROM order_items i JOIN orders o ON o.id = i.order_id JOIN restaurants r ON r.id = o.restaurant_id WHERE ${IN_RANGE}
       GROUP BY i.name, r.id ORDER BY quantity DESC, i.name LIMIT 5`,
      [days],
    ),
  ]);
  res.json({ ...now.rows[0], daily: daily.rows, restaurants: restaurants.rows, dishes: dishes.rows });
});

/** Adds a rain fee to every new order for delivery now, until turned off. */
adminDashboardRoutes.put('/rain', async (req, res) => {
  await query('UPDATE settings SET rain_fee_on = $1', [flag(req.body?.rain_fee_on, 'rain fee')]);
  notifyChange();
  res.status(204).end();
});
