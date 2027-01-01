import { Router } from 'express';
import { query } from './db.js';
import { HttpError } from './errors.js';
import { readInt } from './input.js';
import { ITEMS } from './order-actions.js';

export const myDataRoutes = Router();

// Everything Tomato keeps about a customer, as one file they can download.
const PARTS = {
  profile: 'SELECT id, name, email, phone, city, created_at, gold_until, invite_code, profile_public, allergies, monthly_budget FROM users WHERE id = $1',
  addresses: 'SELECT label, line, area, directions, lat, lng FROM addresses WHERE user_id = $1 ORDER BY id',
  open_alerts: 'SELECT r.name AS restaurant, a.created_at FROM open_alerts a JOIN restaurants r ON r.id = a.restaurant_id WHERE a.user_id = $1 ORDER BY a.created_at',
  favourites: 'SELECT r.name AS restaurant FROM favourites f JOIN restaurants r ON r.id = f.restaurant_id WHERE f.user_id = $1 ORDER BY r.name',
  favourite_dishes: 'SELECT m.name AS dish, r.name AS restaurant FROM favourite_dishes f JOIN menu_items m ON m.id = f.menu_item_id JOIN restaurants r ON r.id = m.restaurant_id WHERE f.user_id = $1 ORDER BY f.created_at',
  hidden_restaurants: 'SELECT r.name AS restaurant FROM hidden_restaurants h JOIN restaurants r ON r.id = h.restaurant_id WHERE h.user_id = $1 ORDER BY h.created_at',
  orders: `SELECT o.id, o.created_at, r.name AS restaurant, o.status, o.pickup, o.address, o.area, o.directions, o.instructions, o.note, o.recipient_name, o.recipient_phone,
             o.payment_method, o.payment_status, o.subtotal, o.discount, o.delivery_fee, o.tax, o.tip, o.total, o.wallet_used, o.delivered_at, ${ITEMS}
           FROM orders o JOIN restaurants r ON r.id = o.restaurant_id WHERE o.customer_id = $1 ORDER BY o.id`,
  reviews: `SELECT v.order_id, r.name AS restaurant, v.rating, v.agent_rating, v.comment, v.photos, v.created_at
            FROM reviews v JOIN orders o ON o.id = v.order_id JOIN restaurants r ON r.id = v.restaurant_id WHERE o.customer_id = $1 ORDER BY v.created_at`,
  lunch_plans: `SELECT r.name AS restaurant, m.name AS dish, p.quantity, p.weekdays, p.deliver_at, p.paused, p.created_at
                FROM lunch_plans p JOIN restaurants r ON r.id = p.restaurant_id JOIN menu_items m ON m.id = p.menu_item_id WHERE p.customer_id = $1 ORDER BY p.id`,
  wallet: 'SELECT amount, kind, order_id, created_at FROM wallet_entries WHERE user_id = $1 ORDER BY id',
  table_bookings: `SELECT r.name AS restaurant, b.starts_at, b.guests, b.note, b.status FROM table_bookings b JOIN restaurants r ON r.id = b.restaurant_id
                   WHERE b.customer_id = $1 ORDER BY b.id`,
  dining_bills: 'SELECT r.name AS restaurant, d.amount, d.discount, d.paid, d.created_at FROM dining_bills d JOIN restaurants r ON r.id = d.restaurant_id WHERE d.customer_id = $1 ORDER BY d.id',
  gift_cards_sent: 'SELECT amount, recipient_name, recipient_email, message, created_at, redeemed_at FROM gift_cards WHERE sender_id = $1 ORDER BY id',
  help_requests: `SELECT s.order_id, s.problem, s.created_at, (SELECT json_agg(json_build_object('from_tomato', m.from_admin, 'text', m.text, 'at', m.created_at) ORDER BY m.id)
                    FROM support_messages m WHERE m.request_id = s.id) AS messages
                  FROM support_requests s JOIN orders o ON o.id = s.order_id WHERE o.customer_id = $1 ORDER BY s.id`,
};

myDataRoutes.get('/data', async (req, res) => {
  if (req.user?.role !== 'customer') throw new HttpError(403, 'Only customers can download their data here.');
  const data = { downloaded_at: new Date().toISOString() };
  for (const [part, sql] of Object.entries(PARTS)) data[part] = (await query(sql, [req.user.id])).rows;
  data.profile = data.profile[0];
  res.set('Content-Disposition', 'attachment; filename="my-tomato-data.json"');
  res.json(data);
});

// A customer's year on Tomato: delivered orders only, counted by India time.
/** What the customer spent this month in India time, counted like the year: food paid by card, cash or wallet. */
async function budgetOf(userId) {
  const { rows: [row] } = await query(
    `SELECT u.monthly_budget AS budget, to_char(now() AT TIME ZONE 'Asia/Kolkata', 'FMMonth') AS month,
            (SELECT coalesce(sum(o.total + o.wallet_used), 0)::int FROM orders o WHERE o.customer_id = u.id AND o.status NOT IN ('cancelled', 'awaiting_payment')
               AND date_trunc('month', o.created_at AT TIME ZONE 'Asia/Kolkata') = date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata')) AS spent
       FROM users u WHERE u.id = $1`, [userId]);
  return row;
}

myDataRoutes.get('/budget', async (req, res) => {
  if (req.user?.role !== 'customer') throw new HttpError(403, 'Only customers have a food budget.');
  res.json(await budgetOf(req.user.id));
});

myDataRoutes.put('/budget', async (req, res) => {
  if (req.user?.role !== 'customer') throw new HttpError(403, 'Only customers have a food budget.');
  const budget = req.body?.budget === null ? null : readInt(req.body?.budget, 'Your monthly budget', 500, 100_000);
  await query('UPDATE users SET monthly_budget = $1 WHERE id = $2', [budget, req.user.id]);
  res.json(await budgetOf(req.user.id));
});

myDataRoutes.get('/year', async (req, res) => {
  if (req.user?.role !== 'customer') throw new HttpError(403, 'Only customers have a year on Tomato.');
  const now = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 4);
  const year = /^20\d\d$/.test(req.query.year ?? '') ? Number(req.query.year) : Number(now);
  const IN_YEAR = `o.customer_id = $1 AND o.status = 'delivered' AND extract(year FROM o.created_at AT TIME ZONE 'Asia/Kolkata') = $2`;
  const args = [req.user.id, year];
  const { rows: [totals] } = await query(
    `SELECT count(*)::int AS orders, coalesce(sum(o.total + o.wallet_used), 0)::int AS spent,
            coalesce(sum(o.deal_discount + o.discount + o.gold_saved), 0)::int AS saved, count(DISTINCT o.restaurant_id)::int AS places
       FROM orders o WHERE ${IN_YEAR}`, args);
  const { rows: [place] } = await query(
    `SELECT r.id, r.name, count(*)::int AS orders FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
      WHERE ${IN_YEAR} GROUP BY r.id ORDER BY count(*) DESC, max(o.id) DESC LIMIT 1`, args);
  const { rows: [dish] } = await query(
    `SELECT i.name, sum(i.quantity)::int AS times FROM order_items i JOIN orders o ON o.id = i.order_id
      WHERE ${IN_YEAR} GROUP BY i.name ORDER BY sum(i.quantity) DESC, max(o.id) DESC LIMIT 1`, args);
  res.json({ year, ...totals, top_restaurant: place ?? null, top_dish: dish ?? null });
});
