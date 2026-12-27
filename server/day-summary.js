import { query } from './db.js';
import { tellAdmins } from './notify.js';
import { IS_LATE } from './order-actions.js';

/** India time when admins hear how the day went. */
export const SUMMARY_AT = '23:30';
const INDIA_MS = 5.5 * 3_600_000;
const ON_DAY = (column) => `(${column} AT TIME ZONE 'Asia/Kolkata')::date = $1::date`;

/** How the India day `day` (YYYY-MM-DD) went across Tomato. */
export async function daySummary(day) {
  const { rows: [s] } = await query(
    `SELECT count(*) FILTER (WHERE o.status <> 'awaiting_payment' AND ${ON_DAY('o.created_at')})::int AS orders,
       count(*) FILTER (WHERE o.status = 'delivered' AND ${ON_DAY('o.delivered_at')})::int AS delivered,
       coalesce(sum(o.total + o.wallet_used) FILTER (WHERE o.status = 'delivered' AND ${ON_DAY('o.delivered_at')}), 0)::int AS sales,
       count(*) FILTER (WHERE o.status = 'cancelled' AND ${ON_DAY('o.created_at')})::int AS cancelled,
       count(*) FILTER (WHERE o.status = 'delivered' AND ${ON_DAY('o.delivered_at')} AND ${IS_LATE})::int AS late,
       (SELECT count(*)::int FROM support_requests s WHERE ${ON_DAY('s.created_at')}) AS help,
       (SELECT count(*)::int FROM users u WHERE u.role = 'customer' AND ${ON_DAY('u.created_at')}) AS new_customers
     FROM orders o`,
    [day],
  );
  return { day, ...s };
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The notification for a day's summary. */
export const summaryNote = (s) => ({
  title: `Tomato on ${new Date(`${s.day}T12:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })}: ${plural(s.orders, 'order')}, ₹${s.sales.toLocaleString('en-IN')} in sales`,
  body: [`${s.delivered} delivered`, `${s.cancelled} cancelled`, `${s.late} late`, plural(s.help, 'help request'), plural(s.new_customers, 'new customer')].join(', ') + '.',
  url: '/admin/reports',
});

/**
 * Tells admins how the day went, once, after 11:30 pm India time; or the next time the app runs, if it was off then.
 * Claimed in the database first, so two app servers cannot both send it. A day without orders sends nothing.
 */
export async function sendDaySummary(now = Date.now()) {
  const india = new Date(now + INDIA_MS).toISOString();
  const today = india.slice(0, 10);
  const day = india.slice(11, 16) >= SUMMARY_AT ? today : new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10);
  const { rowCount } = await query('UPDATE settings SET day_summary_for = $1 WHERE day_summary_for < $1::date', [day]);
  if (!rowCount) return null;
  const summary = await daySummary(day);
  if (summary.orders) await tellAdmins(summaryNote(summary));
  return summary;
}
