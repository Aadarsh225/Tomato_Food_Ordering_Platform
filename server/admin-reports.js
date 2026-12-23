import { Router } from 'express';
import { query } from './db.js';
import { HttpError } from './errors.js';
import { isId, readText, text } from './input.js';
import { PACKAGING, SALES, payout } from './kitchen.js';
import { IS_LATE } from './order-actions.js';
import { notifyChange } from './live.js';
import { isPhoto } from './menu.js';
import { SPONSOR_FEES } from './sponsored.js';

const MAX_DAYS = 366;
const isDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

/** A from and to date, as YYYY-MM-DD, both included. */
function readRange(from, to) {
  if (!isDate(from) || !isDate(to)) throw new HttpError(400, 'Choose a start and end date.');
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  if (days < 0) throw new HttpError(400, 'The end date must be on or after the start date.');
  if (days >= MAX_DAYS) throw new HttpError(400, `Choose up to ${MAX_DAYS} days.`);
  return [from, to];
}

/** A cell for a spreadsheet. Text starting like a formula gets a quote first, so a name such as =SUM(...) is never run. */
function cell(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return String(value);
  let s = value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export const toCsv = (columns, rows) => [columns.map(([, label]) => cell(label)).join(','), ...rows.map((row) => columns.map(([key]) => cell(row[key])).join(','))].join('\r\n');

const INDIA_TIME = (column) => `to_char(${column} AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI')`;
const INDIA_DAY = (column) => `(${column} AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $1::date AND $2::date`;

export const REPORTS = {
  // Orders by the day they were placed. Only names, never phone numbers or addresses.
  orders: {
    columns: [['id', 'Order'], ['placed_at', 'Placed at (India)'], ['restaurant', 'Restaurant'], ['customer', 'Customer'], ['status', 'Status'], ['payment_method', 'Payment'],
      ['payment_status', 'Payment status'], ['subtotal', 'Item total'], ['deal_discount', 'Restaurant deal'], ['discount', 'Coupon or rescue discount'], ['coupon_code', 'Coupon'],
      ['gold_discount', 'Gold discount'], ['delivery_fee', 'Delivery fee'], ['tax', 'Tax'], ['tip', 'Tip'], ['paid', 'Total paid'], ['wallet_used', 'From wallet'], ['agent', 'Agent'], ['delivered_at', 'Delivered at (India)']],
    sql: `SELECT o.id, ${INDIA_TIME('o.created_at')} AS placed_at, r.name AS restaurant, c.name AS customer, o.status, o.payment_method, o.payment_status, o.subtotal, o.deal_discount, o.discount,
            o.coupon_code, o.gold_discount, o.delivery_fee, o.tax, o.tip + o.tip_after AS tip, o.total + o.wallet_used AS paid, o.wallet_used, a.name AS agent, ${INDIA_TIME('o.delivered_at')} AS delivered_at
          FROM orders o JOIN restaurants r ON r.id = o.restaurant_id JOIN users c ON c.id = o.customer_id LEFT JOIN users a ON a.id = o.agent_id
          WHERE ${INDIA_DAY('o.created_at')} ORDER BY o.id`,
  },
  // What each restaurant is owed for the days chosen, worked out as on its own payout page.
  payouts: {
    columns: [['restaurant', 'Restaurant'], ['orders', 'Delivered orders'], ['sales', 'Food sales'], ['dining', 'Dining bills'], ['packaging', 'Packaging'], ['commission', 'Commission'], ['sponsored', 'Sponsored week'], ['payout', 'Payout']],
    sql: `SELECT r.id, r.name AS restaurant, count(o.id)::int AS orders, ${SALES} AS sales, ${PACKAGING} AS packaging, ${SPONSOR_FEES('r.id', '$1::date', '$2::date')} AS sponsored,
            (SELECT coalesce(sum(b.amount - b.discount), 0)::int FROM dining_bills b WHERE b.restaurant_id = r.id AND ${INDIA_DAY('b.created_at')}) AS dining
          FROM restaurants r LEFT JOIN orders o ON o.restaurant_id = r.id AND o.status = 'delivered' AND ${INDIA_DAY('o.delivered_at')}
          GROUP BY r.id ORDER BY r.name`,
    map: payout,
  },
  agents: {
    columns: [['agent', 'Agent'], ['email', 'Email'], ['deliveries', 'Deliveries'], ['delivery_pay', 'Delivery pay'], ['bonuses', 'Goal bonuses'], ['total', 'Total earned'], ['cash', 'Cash collected']],
    sql: `SELECT u.id, u.name AS agent, u.email, count(o.id)::int AS deliveries, coalesce(sum(o.agent_earning), 0)::int AS delivery_pay,
            (SELECT coalesce(sum(b.amount), 0)::int FROM agent_bonuses b WHERE b.agent_id = u.id AND b.day BETWEEN $1::date AND $2::date) AS bonuses,
            coalesce(sum(o.total) FILTER (WHERE o.payment_method = 'cod'), 0)::int AS cash
          FROM users u LEFT JOIN orders o ON o.agent_id = u.id AND o.status = 'delivered' AND ${INDIA_DAY('o.delivered_at')}
          WHERE u.role = 'agent' GROUP BY u.id ORDER BY u.name`,
    map: (row) => ({ ...row, total: row.delivery_pay + row.bonuses }),
  },
  // How often each restaurant and agent delivered later than promised. Takeaway orders have no promise.
  ontime: {
    columns: [['kind', 'Type'], ['name', 'Name'], ['deliveries', 'Deliveries'], ['late', 'Late'], ['late_percent', 'Late %']],
    sql: `SELECT 'Restaurant' AS kind, r.name, count(o.id)::int AS deliveries, count(o.id) FILTER (WHERE ${IS_LATE})::int AS late
          FROM restaurants r LEFT JOIN orders o ON o.restaurant_id = r.id AND o.status = 'delivered' AND o.promised_by IS NOT NULL AND ${INDIA_DAY('o.delivered_at')}
          GROUP BY r.id
          UNION ALL
          SELECT 'Agent', u.name, count(o.id)::int, count(o.id) FILTER (WHERE ${IS_LATE})::int
          FROM users u LEFT JOIN orders o ON o.agent_id = u.id AND o.status = 'delivered' AND o.promised_by IS NOT NULL AND ${INDIA_DAY('o.delivered_at')}
          WHERE u.role = 'agent' GROUP BY u.id
          ORDER BY 1 DESC, 2`,
    map: (row) => ({ ...row, late_percent: row.deliveries ? Math.round((row.late * 100) / row.deliveries) : null }),
  },
};

// Mounted inside the admin routes, which already require the admin role.
export const adminReportRoutes = Router();

adminReportRoutes.get('/:kind', async (req, res) => {
  const report = Object.hasOwn(REPORTS, req.params.kind) ? REPORTS[req.params.kind] : null;
  if (!report) throw new HttpError(404, 'Report not found.');
  const [from, to] = readRange(req.query.from, req.query.to);
  const { rows } = await query(report.sql, [from, to]);
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="tomato-${req.params.kind}-${from}-to-${to}.csv"`);
  // The mark at the start makes Excel read the file as UTF-8.
  res.send(`\uFEFF${toCsv(report.columns, report.map ? rows.map(report.map) : rows)}\r\n`);
});

const COLUMNS = "id, title, subtitle, image, link, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on";
const TODAY = "(now() AT TIME ZONE 'Asia/Kolkata')::date";

/** Only a page of this site, so a banner can never send people elsewhere. */
function readBanner(body) {
  const link = text(body?.link);
  if (!/^\/[A-Za-z0-9\-._~/?=&%]*$/.test(link) || link.startsWith('//') || link.length > 200) throw new HttpError(400, 'The link must be a page on Tomato, such as /collections/biryani or /gift-cards.');
  if (!isPhoto(body.image)) throw new HttpError(400, 'Upload a picture for the banner.');
  const [startsOn, endsOn] = readRange(body.starts_on, body.ends_on);
  return [readText(body.title, 'a title', 3, 60), readText(body.subtitle ?? '', 'a subtitle', 0, 120), body.image, link, startsOn, endsOn];
}

export const adminBannerRoutes = Router();

adminBannerRoutes.get('/', async (req, res) => {
  const { rows } = await query(`SELECT ${COLUMNS}, starts_on <= ${TODAY} AND ends_on >= ${TODAY} AS is_live FROM banners ORDER BY starts_on DESC, id DESC`);
  res.json(rows);
});

adminBannerRoutes.post('/', async (req, res) => {
  const { rows: [banner] } = await query(`INSERT INTO banners (title, subtitle, image, link, starts_on, ends_on) VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${COLUMNS}`, readBanner(req.body));
  notifyChange();
  res.status(201).json(banner);
});

adminBannerRoutes.put('/:id', async (req, res) => {
  const values = readBanner(req.body);
  const { rowCount } = isId(req.params.id)
    ? await query('UPDATE banners SET title = $1, subtitle = $2, image = $3, link = $4, starts_on = $5, ends_on = $6 WHERE id = $7', [...values, req.params.id]) : { rowCount: 0 };
  if (!rowCount) throw new HttpError(404, 'Banner not found.');
  notifyChange();
  res.status(204).end();
});

adminBannerRoutes.delete('/:id', async (req, res) => {
  const { rowCount } = isId(req.params.id) ? await query('DELETE FROM banners WHERE id = $1', [req.params.id]) : { rowCount: 0 };
  if (!rowCount) throw new HttpError(404, 'Banner not found.');
  notifyChange();
  res.status(204).end();
});

/** The banners showing today, for everyone. */
export const bannerRoutes = Router();
bannerRoutes.get('/', async (req, res) => {
  const { rows } = await query(`SELECT ${COLUMNS} FROM banners WHERE starts_on <= ${TODAY} AND ends_on >= ${TODAY} ORDER BY starts_on DESC, id DESC LIMIT 6`);
  res.json(rows);
});
