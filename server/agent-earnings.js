import { query } from './db.js';
import { HttpError } from './errors.js';
import { paidWeeks } from './paid-weeks.js';

const DAY = "(o.delivered_at AT TIME ZONE 'Asia/Kolkata')::date";
const MAX_WEEKS_AGO = 52;

/** One week of work, Monday to Sunday in India. `weeksAgo` is 0 for this week. */
export async function weekOfEarnings(agentId, weeksAgo) {
  if (!Number.isInteger(weeksAgo) || weeksAgo < 0 || weeksAgo > MAX_WEEKS_AGO) throw new HttpError(400, `Choose a week from 0 to ${MAX_WEEKS_AGO} weeks ago.`);
  const monday = "(date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata')::date - 7 * $2::int)";
  const [days, deliveries, parts] = await Promise.all([
    query(
      `SELECT to_char(d.day, 'YYYY-MM-DD') AS day, count(o.id)::int AS deliveries,
         (SELECT coalesce(sum(b.amount), 0)::int FROM agent_bonuses b WHERE b.agent_id = $1 AND b.day = d.day::date) AS bonus,
         coalesce(sum(o.agent_earning), 0)::int + (SELECT coalesce(sum(b.amount), 0)::int FROM agent_bonuses b WHERE b.agent_id = $1 AND b.day = d.day::date) AS earned,
         coalesce(sum(o.total) FILTER (WHERE o.payment_method = 'cod'), 0)::int AS cash
       FROM generate_series(${monday}, ${monday} + 6, interval '1 day') AS d(day)
       LEFT JOIN orders o ON o.agent_id = $1 AND o.status = 'delivered' AND ${DAY} = d.day::date
       GROUP BY d.day ORDER BY d.day`,
      [agentId, weeksAgo],
    ),
    query(
      `SELECT o.id, o.area, o.agent_earning, o.tip + o.tip_after AS tip, o.peak_pay, o.distance_km, o.delivered_at, r.name AS restaurant_name,
         CASE WHEN o.payment_method = 'cod' THEN o.total END AS cash
       FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
       WHERE o.agent_id = $1 AND o.status = 'delivered' AND ${DAY} BETWEEN ${monday} AND ${monday} + 6
       ORDER BY o.delivered_at DESC`,
      [agentId, weeksAgo],
    ),
    // Where the week's money came from. An order's earning already holds its tips, rush hour pay and weather or late fees.
    query(
      `SELECT coalesce(sum(o.agent_earning - o.tip - o.tip_after - o.peak_pay - o.agent_bonus), 0)::int AS trips,
         coalesce(sum(o.tip + o.tip_after), 0)::int AS tips, count(*) FILTER (WHERE o.tip + o.tip_after > 0)::int AS tipped,
         coalesce(sum(o.peak_pay), 0)::int AS rush, coalesce(sum(o.agent_bonus), 0)::int AS fees,
         (SELECT coalesce(sum(b.amount), 0)::int FROM agent_bonuses b WHERE b.agent_id = $1 AND b.day BETWEEN ${monday} AND ${monday} + 6) AS goals
       FROM orders o WHERE o.agent_id = $1 AND o.status = 'delivered' AND ${DAY} BETWEEN ${monday} AND ${monday} + 6`,
      [agentId, weeksAgo],
    ),
  ]);
  const paid = (await paidWeeks('agent', agentId))[days.rows[0].day] ?? null;
  return { days: days.rows, deliveries: deliveries.rows, parts: parts.rows[0], hasOlder: weeksAgo < MAX_WEEKS_AGO, paid };
}
