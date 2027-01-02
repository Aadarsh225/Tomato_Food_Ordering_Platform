import { Router } from 'express';
import { requireRole } from './auth.js';
import { answerBooking, kitchenBookings } from './bookings.js';
import { pool, query, transaction } from './db.js';
import { readStampCard } from './stamps.js';
import { reportReview, reportsOf } from './review-reports.js';
import { DEAL, readDeal } from './deals.js';
import { kitchenBills } from './dining-bills.js';
import { acceptOrder } from './dispatch.js';
import { HttpError } from './errors.js';
import { isId, readInt, readText, text } from './input.js';
import { notifyChange, notifyUser } from './live.js';
import { MENU_COLUMNS, SPECIAL_ID, addCombo, addDish, backInStock, flag, receivePhoto, removeDish, saveDish, setDishAvailable } from './menu.js';
import { tellBackInStock, tellPriceDrop } from './notify.js';
import { ITEMS, KITCHEN_MESSAGES, KITCHEN_NOTES, MAX_CODE_ATTEMPTS, REJECT_REASONS, addEvent, cancelOrder, completeDelivery, lockOrder, requireDue } from './order-actions.js';
import { COMMISSION_PERCENT } from './pricing.js';
import { reviewsOf } from './reviews.js';
import { HOURS, OPEN_NOW, PAUSED_UNTIL, readHours } from './schedule.js';
import { paidWeeks } from './paid-weeks.js';
import { SPONSOR_FEES, kitchenSponsorRoutes } from './sponsored.js';
import { kitchenStaffRoutes, staffMayUse } from './kitchen-staff.js';
import { kitchenComplaintRoutes } from './complaints.js';
import { replyTemplateRoutes } from './reply-templates.js';
import { importMenu } from './menu-import.js';
import { kitchenActivityRoutes, recordKitchenActivity } from './kitchen-activity.js';

export const kitchenRoutes = Router();
const KITCHEN = ['placed', 'confirmed', 'preparing', 'ready'];
const TODAY = "(o.delivered_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date";

kitchenRoutes.use(requireRole('restaurant'));
kitchenRoutes.use(async (req, res, next) => {
  const { rows: [restaurant] } = await query(`SELECT r.id, r.name, r.area, r.image, r.pure_veg, r.is_open, r.eta_minutes AS set_eta, r.learned_kitchen, r.learned_from, ${OPEN_NOW} AS is_open_now, ${HOURS}, ${PAUSED_UNTIL},
    CASE WHEN r.busy_until > now() THEN r.busy_minutes ELSE 0 END AS busy_minutes, CASE WHEN r.busy_until > now() THEN r.busy_until END AS busy_until
    FROM restaurants r WHERE r.owner_id = $1 OR r.id = $2`, [req.user.id, req.user.restaurant_id]);
  if (!restaurant) throw new HttpError(403, 'Your account is not linked to a restaurant.');
  req.restaurant = restaurant;
  req.isOwner = !req.user.restaurant_id;
  if (!req.isOwner && !staffMayUse(req)) throw new HttpError(403, 'Only the restaurant owner can do this.');
  next();
});
kitchenRoutes.use('/sponsored', kitchenSponsorRoutes);
kitchenRoutes.use('/staff', kitchenStaffRoutes);
kitchenRoutes.use('/activity', kitchenActivityRoutes);
kitchenRoutes.use('/complaints', kitchenComplaintRoutes);
kitchenRoutes.use('/reply-templates', replyTemplateRoutes);
kitchenRoutes.use(recordKitchenActivity);

// The kitchen sees the customer's first name, never their phone number or address.
kitchenRoutes.get('/', async (req, res) => {
  const [orders, today] = await Promise.all([
    query(
      `SELECT o.id, o.status, o.note, o.subtotal, o.created_at, o.ready_by, o.scheduled_for, o.starts_at, o.pickup, o.no_cutlery,
         CASE WHEN o.pickup AND o.payment_status <> 'paid' THEN o.total END AS collect, coalesce(o.starts_at <= now(), TRUE) AS is_due, split_part(c.name, ' ', 1) AS customer_name,
         (SELECT count(*)::int FROM orders p WHERE p.customer_id = o.customer_id AND p.restaurant_id = o.restaurant_id AND p.status = 'delivered' AND p.id < o.id) AS past_orders,
         a.name AS agent_name, a.phone AS agent_phone, o.agent_arrived_at, ${KITCHEN_NOTES}, ${ITEMS}
       FROM orders o JOIN users c ON c.id = o.customer_id LEFT JOIN users a ON a.id = o.agent_id
       WHERE o.restaurant_id = $1 AND o.status = ANY($2) ORDER BY coalesce(o.starts_at, o.created_at), o.id`,
      [req.restaurant.id, KITCHEN],
    ),
    query(
      `SELECT count(*)::int AS orders, coalesce(sum(o.subtotal), 0)::int AS sales
       FROM orders o WHERE o.restaurant_id = $1 AND o.status = 'delivered' AND ${TODAY}`,
      [req.restaurant.id],
    ),
  ]);
  // Staff see how many orders went out today, not the money.
  const { sales, ...count } = today.rows[0];
  res.json({ restaurant: req.restaurant, orders: orders.rows, today: req.isOwner ? { ...count, sales } : count, rejectReasons: REJECT_REASONS, isOwner: req.isOwner });
});

kitchenRoutes.get('/history', async (req, res) => {
  const { rows } = await query(
    `SELECT o.id, o.status, o.subtotal, o.cancel_reason, o.created_at, ${ITEMS}
     FROM orders o WHERE o.restaurant_id = $1 AND NOT o.status = ANY($2)
       AND EXISTS (SELECT 1 FROM order_events e WHERE e.order_id = o.id AND e.status = 'placed') ORDER BY o.id DESC LIMIT 100`,
    [req.restaurant.id, KITCHEN],
  );
  res.json(rows);
});

// Weeks run Monday to Sunday in India. Food sales are the menu prices, less the restaurant's own deal and the half
// taken off a rescued order; other discounts are Tomato's. Packaging charges go to the restaurant in full.
// Dining is bills paid at the table, less the restaurant's dining discount; Gold's extra is Tomato's.
// Dishes that ran out and were removed are taken off, at their menu price.
export const SALES = `coalesce(sum(o.subtotal - o.deal_discount - CASE WHEN o.rescued_from IS NOT NULL THEN o.discount ELSE 0 END
  - (SELECT coalesce(sum(x.price * x.quantity), 0) FROM order_items x WHERE x.order_id = o.id AND x.ran_out = 'removed')), 0)::int`;
export const PACKAGING = "coalesce(sum((SELECT sum((f->>'amount')::int) FROM jsonb_array_elements(o.fees) f WHERE f->>'name' = 'Packaging')), 0)::int";
/** What a restaurant is paid, from its sales, dining bills and packaging, less any sponsored week's fee. */
export function payout(row) {
  const commission = Math.round(((row.sales + row.dining) * COMMISSION_PERCENT) / 100);
  return { ...row, commission, payout: row.sales + row.dining + row.packaging - commission - row.sponsored };
}

kitchenRoutes.get('/payouts', async (req, res) => {
  const { rows } = await query(
    `SELECT to_char(w.week, 'YYYY-MM-DD') AS week, count(o.id)::int AS orders, ${SALES} AS sales, ${PACKAGING} AS packaging, ${SPONSOR_FEES('$1', 'w.week::date', 'w.week::date')} AS sponsored,
       (SELECT coalesce(sum(b.amount - b.discount), 0)::int FROM dining_bills b WHERE b.restaurant_id = $1 AND date_trunc('week', b.created_at AT TIME ZONE 'Asia/Kolkata') = w.week) AS dining
     FROM generate_series(date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata') - interval '7 weeks', date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata'), interval '1 week') w(week)
     LEFT JOIN orders o ON o.restaurant_id = $1 AND o.status = 'delivered' AND date_trunc('week', o.delivered_at AT TIME ZONE 'Asia/Kolkata') = w.week
     GROUP BY w.week ORDER BY w.week DESC`,
    [req.restaurant.id],
  );
  const paid = await paidWeeks('restaurant', req.restaurant.id);
  res.json({
    percent: COMMISSION_PERCENT,
    weeks: rows.map((row) => ({ ...payout(row), paid: paid[row.week] ?? null })),
  });
});

// Insights count delivered orders on the day of delivery in India; busy hours use when the order was placed.
const INDIA = (column) => `(${column} AT TIME ZONE 'Asia/Kolkata')`;
const SINCE = (column) => `${INDIA(column)}::date > ${INDIA('now()')}::date - $2::int`;

kitchenRoutes.get('/insights', async (req, res) => {
  const days = Number(req.query.days ?? 7);
  if (![7, 30].includes(days)) throw new HttpError(400, 'Choose 7 or 30 days.');
  const id = req.restaurant.id;
  const DELIVERED = `o.restaurant_id = $1 AND o.status = 'delivered' AND ${SINCE('o.delivered_at')}`;
  const [daily, dishes, hours, ratings, customers, dishRatings, pickup, cancelled] = await Promise.all([
    query(
      `SELECT to_char(d.day, 'YYYY-MM-DD') AS day, ${SALES} AS sales, count(o.id)::int AS orders
       FROM generate_series(${INDIA('now()')}::date - ($2::int - 1), ${INDIA('now()')}::date, interval '1 day') AS d(day)
       LEFT JOIN orders o ON o.restaurant_id = $1 AND o.status = 'delivered' AND ${INDIA('o.delivered_at')}::date = d.day::date
       GROUP BY d.day ORDER BY d.day`,
      [id, days],
    ),
    query(
      `SELECT i.name, sum(i.quantity)::int AS quantity, sum(i.price * i.quantity)::int AS sales
       FROM order_items i JOIN orders o ON o.id = i.order_id WHERE ${DELIVERED}
       GROUP BY i.name ORDER BY quantity DESC, i.name LIMIT 5`,
      [id, days],
    ),
    query(
      `SELECT extract(hour FROM ${INDIA('o.created_at')})::int AS hour, count(*)::int AS orders
       FROM orders o WHERE ${DELIVERED} GROUP BY hour ORDER BY orders DESC, hour LIMIT 3`,
      [id, days],
    ),
    // This period against the one just before it, so the restaurant can see the direction.
    query(
      `SELECT round(avg(rating) FILTER (WHERE ${SINCE('created_at')}), 1)::float AS now, count(*) FILTER (WHERE ${SINCE('created_at')})::int AS count,
         round(avg(rating) FILTER (WHERE NOT ${SINCE('created_at')}), 1)::float AS before
       FROM reviews WHERE restaurant_id = $1 AND ${INDIA('created_at')}::date > ${INDIA('now()')}::date - 2 * $2::int`,
      [id, days],
    ),
    query(
      `SELECT count(DISTINCT o.customer_id)::int AS total, count(*) FILTER (WHERE o.no_cutlery)::int AS no_cutlery, count(*)::int AS orders,
         count(DISTINCT o.customer_id) FILTER (WHERE EXISTS (SELECT 1 FROM orders p WHERE p.restaurant_id = $1 AND p.customer_id = o.customer_id
           AND p.status = 'delivered' AND p.delivered_at < o.delivered_at))::int AS returning
       FROM orders o WHERE ${DELIVERED}`,
      [id, days],
    ),
    // Lowest rated first, so the dishes that need attention stand out. Counted by when the order was rated.
    query(
      `SELECT m.id, m.name, round(avg(d.rating), 1)::float AS rating, count(*)::int AS count
       FROM dish_ratings d JOIN reviews v ON v.order_id = d.order_id JOIN menu_items m ON m.id = d.menu_item_id
       WHERE m.restaurant_id = $1 AND ${SINCE('v.created_at')}
       GROUP BY m.id ORDER BY rating, count DESC, m.name LIMIT 10`,
      [id, days],
    ),
    // How delivery agents found the counter, counted by when the order was placed.
    query(
      `SELECT round(avg(pickup_rating), 1)::float AS rating, count(*)::int AS count,
         count(*) FILTER (WHERE 'kept_waiting' = ANY(pickup_problems))::int AS kept_waiting, count(*) FILTER (WHERE 'poor_packing' = ANY(pickup_problems))::int AS poor_packing
       FROM orders WHERE restaurant_id = $1 AND pickup_rating IS NOT NULL AND ${SINCE('created_at')}`,
      [id, days],
    ),
    // Orders customers cancelled before the kitchen accepted them, and why, if they said.
    query(
      `SELECT count(*)::int AS count, count(*) FILTER (WHERE cancel_why = 'changed_mind')::int AS changed_mind, count(*) FILTER (WHERE cancel_why = 'mistake')::int AS mistake,
         count(*) FILTER (WHERE cancel_why = 'too_long')::int AS too_long, count(*) FILTER (WHERE cancel_why = 'wrong_details')::int AS wrong_details
       FROM orders WHERE restaurant_id = $1 AND status = 'cancelled' AND cancel_reason = 'Cancelled by the customer' AND ${SINCE('created_at')}`,
      [id, days],
    ),
  ]);
  res.json({ daily: daily.rows, dishes: dishes.rows, hours: hours.rows, ratings: ratings.rows[0], customers: customers.rows[0], dish_ratings: dishRatings.rows, pickup: pickup.rows[0], cancelled: cancelled.rows[0] });
});

kitchenRoutes.get('/bookings', kitchenBookings);
kitchenRoutes.get('/bills', kitchenBills);
kitchenRoutes.post('/bookings/:id/:answer', answerBooking);

kitchenRoutes.put('/hours', async (req, res) => {
  await query('UPDATE restaurants SET opens_at = $1, closes_at = $2 WHERE id = $3', [...readHours(req.body), req.restaurant.id]);
  notifyChange();
  res.status(204).end();
});

const BUSY_MINUTES = [0, 10, 20];

/** Adds minutes to the delivery time customers see, for the next hour. 0 goes back to normal. */
const MAX_CLOSED_DAYS = 30;
/** Replaces the restaurant's coming closed days, each a YYYY-MM-DD India date from today to a year ahead. */
kitchenRoutes.put('/closed-dates', async (req, res) => {
  const dates = req.body?.dates;
  const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const yearAhead = new Date(Date.now() + 5.5 * 3_600_000 + 366 * 86_400_000).toISOString().slice(0, 10);
  const isDay = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d);
  if (!Array.isArray(dates) || dates.length > MAX_CLOSED_DAYS || !dates.every((d) => isDay(d) && d >= today && d <= yearAhead)) {
    throw new HttpError(400, `Choose up to ${MAX_CLOSED_DAYS} days, from today to a year ahead.`);
  }
  await query('UPDATE restaurants SET closed_dates = $1::date[] WHERE id = $2', [[...new Set(dates)].sort(), req.restaurant.id]);
  notifyChange();
  res.status(204).end();
});

kitchenRoutes.put('/busy', async (req, res) => {
  const minutes = req.body?.minutes;
  if (!BUSY_MINUTES.includes(minutes)) throw new HttpError(400, 'Choose 0, 10 or 20 extra minutes.');
  await query("UPDATE restaurants SET busy_minutes = $1, busy_until = CASE WHEN $1 > 0 THEN now() + interval '1 hour' END WHERE id = $2", [minutes, req.restaurant.id]);
  notifyChange();
  res.status(204).end();
});

/** Stops new orders for half an hour; orders booked for later still come in. */
kitchenRoutes.put('/pause', async (req, res) => {
  const paused = flag(req.body?.paused, 'paused');
  await query("UPDATE restaurants SET paused_until = CASE WHEN $1 THEN now() + interval '30 minutes' END WHERE id = $2", [paused, req.restaurant.id]);
  notifyChange();
  res.status(204).end();
});

kitchenRoutes.put('/open', async (req, res) => {
  await query('UPDATE restaurants SET is_open = $1 WHERE id = $2', [flag(req.body?.is_open, 'open'), req.restaurant.id]);
  notifyChange();
  res.status(204).end();
});

/** Changes one of this restaurant's orders while it is at one of the given stages. */
async function changeOrder(req, res, stages, change) {
  if (!isId(req.params.id)) throw new HttpError(404, 'Order not found.');
  const customerId = await transaction(async (db) => {
    const order = await lockOrder(db, req.params.id);
    if (order.restaurant_id !== req.restaurant.id) throw new HttpError(404, 'Order not found.');
    if (!stages.includes(order.status)) throw new HttpError(409, 'This order has already moved on. The list is now up to date.');
    await change(db, order);
    return order.customer_id;
  });
  notifyChange(customerId);
  res.status(204).end();
  return customerId;
}

export const MAX_KITCHEN_NOTES = 3;

/** A short note to the customer while the order is on its way, up to 3 an order. Staff may send them too. */
kitchenRoutes.post('/orders/:id/notes', async (req, res) => {
  const text = readText(req.body?.text, 'a note', 3, 200);
  const customerId = await changeOrder(req, res, ['placed', 'confirmed', 'preparing', 'ready', 'picked_up'], async (db, order) => {
    const { rows: [{ sent }] } = await db.query('SELECT count(*)::int AS sent FROM kitchen_notes WHERE order_id = $1', [order.id]);
    if (sent >= MAX_KITCHEN_NOTES) throw new HttpError(409, `You can send up to ${MAX_KITCHEN_NOTES} notes about an order. Call the customer if you need to say more.`);
    await db.query('INSERT INTO kitchen_notes (order_id, text, sent_by) VALUES ($1, $2, $3)', [order.id, text, req.user.id]);
  });
  notifyUser(customerId, { title: `A note from ${req.restaurant.name} about order #${req.params.id}`, body: text, url: `/orders/${req.params.id}` });
});

/** Starts cooking. An admin may already have confirmed the order. */
kitchenRoutes.post('/orders/:id/accept', async (req, res) => {
  const minutes = readInt(req.body?.minutes, 'The cooking time', 5, 90);
  await changeOrder(req, res, ['placed', 'confirmed'], async (db, order) => {
    requireDue(order);
    await acceptOrder(db, order, minutes);
  });
});

kitchenRoutes.post('/orders/:id/reject', async (req, res) => {
  const { reason } = req.body ?? {};
  if (!REJECT_REASONS.includes(reason)) throw new HttpError(400, 'Choose a reason from the list.');
  await changeOrder(req, res, ['placed'], (db, order) => cancelOrder(db, order.id, reason));
});

kitchenRoutes.post('/orders/:id/more-time', async (req, res) => {
  const minutes = readInt(req.body?.minutes, 'The extra time', 5, 30);
  const customerId = await changeOrder(req, res, ['preparing'], (db, order) =>
    db.query('UPDATE orders SET ready_by = greatest(ready_by, now()) + make_interval(mins => $1) WHERE id = $2', [minutes, order.id]));
  notifyUser(customerId, { title: 'Your food needs a little longer', body: `${req.restaurant.name} needs ${minutes} more minutes for order #${req.params.id}.`, url: `/orders/${req.params.id}` });
});

/** Tells the customer a dish has run out, and takes it off the menu. The customer chooses to drop it or cancel. */
kitchenRoutes.post('/orders/:id/items/:item/ran-out', async (req, res) => {
  if (!isId(req.params.item)) throw new HttpError(404, 'That dish is not in this order.');
  let dish;
  const customerId = await changeOrder(req, res, ['placed', 'confirmed', 'preparing'], async (db, order) => {
    const { rows: [line] } = await db.query(
      "UPDATE order_items SET ran_out = 'waiting' WHERE id = $1 AND order_id = $2 AND ran_out IS NULL RETURNING name, menu_item_id",
      [req.params.item, order.id],
    );
    if (!line) throw new HttpError(409, 'That dish is not in this order, or has already been marked.');
    if (line.menu_item_id) await db.query('UPDATE menu_items SET is_available = FALSE WHERE id = $1 AND restaurant_id = $2', [line.menu_item_id, req.restaurant.id]);
    dish = line.name;
  });
  notifyUser(customerId, { title: `${dish} has run out`, body: `${req.restaurant.name} cannot make it. Remove it and get your money back, or cancel the order.`, url: `/orders/${req.params.id}` });
});

kitchenRoutes.post('/orders/:id/ready', async (req, res) => {
  await changeOrder(req, res, ['preparing'], async (db, order) => {
    const { rowCount: waiting } = await db.query("SELECT 1 FROM order_items WHERE order_id = $1 AND ran_out = 'waiting'", [order.id]);
    if (waiting) throw new HttpError(409, 'The customer has not said what to do about the dish that ran out yet.');
    await db.query("UPDATE orders SET status = 'ready' WHERE id = $1", [order.id]);
    await addEvent(db, order.id, 'ready', KITCHEN_MESSAGES.ready);
    if (order.pickup) {
      notifyUser(order.customer_id, { title: 'Your order is ready to collect', body: `Show code ${order.delivery_code} at ${req.restaurant.name}.`, url: `/orders/${order.id}` });
    }
  });
});

/** A takeaway order handed over at the counter, after checking the customer's code as an agent would. */
kitchenRoutes.post('/orders/:id/collected', async (req, res) => {
  const code = text(req.body?.code);
  if (!/^\d{4}$/.test(code)) throw new HttpError(400, 'Enter the 4-digit code from the customer.');
  if (!isId(req.params.id)) throw new HttpError(404, 'Order not found.');
  const locked = 'Too many wrong codes. Ask an admin to mark this order collected.';
  // Returned, not thrown, so a wrong attempt is saved instead of rolled back.
  const { problem, customerId } = await transaction(async (db) => {
    const order = await lockOrder(db, req.params.id);
    if (order.restaurant_id !== req.restaurant.id || !order.pickup) throw new HttpError(404, 'Order not found.');
    if (order.status !== 'ready') throw new HttpError(409, 'Mark the order ready first.');
    if (order.code_attempts >= MAX_CODE_ATTEMPTS) return { problem: locked };
    if (order.delivery_code !== code) {
      await db.query('UPDATE orders SET code_attempts = code_attempts + 1 WHERE id = $1', [order.id]);
      const left = MAX_CODE_ATTEMPTS - order.code_attempts - 1;
      return { problem: left ? `That code is wrong. ${left} ${left === 1 ? 'try' : 'tries'} left.` : locked };
    }
    await completeDelivery(db, order.id);
    return { customerId: order.customer_id };
  });
  if (customerId) notifyChange(customerId);
  if (problem) throw new HttpError(409, problem);
  res.status(204).end();
});

kitchenRoutes.get('/reviews', async (req, res) => {
  const [reviews, reports] = await Promise.all([reviewsOf(req.restaurant.id, { withStarsOnly: true }), reportsOf(req.restaurant.id)]);
  res.json(reviews.map((v) => ({ ...v, report: reports.get(v.id) ?? null })));
});

/** Asks Tomato to hide an unfair review. Owners only. */
kitchenRoutes.post('/reviews/:id/report', async (req, res) => {
  await reportReview(req.restaurant, req.params.id, req.body);
  res.status(204).end();
});

/** Adds or changes the public reply to a review. An empty one removes it. */
kitchenRoutes.put('/reviews/:id/reply', async (req, res) => {
  const reply = readText(req.body?.reply, 'a reply', 0, 500) || null;
  const { rows: [review] } = isId(req.params.id) ? await query(
    `UPDATE reviews v SET reply = $1 FROM orders o, reviews old
     WHERE v.order_id = $2 AND v.restaurant_id = $3 AND NOT v.is_hidden AND o.id = v.order_id AND old.order_id = v.order_id
     RETURNING o.customer_id, old.reply AS old_reply`,
    [reply, req.params.id, req.restaurant.id],
  ) : { rows: [] };
  if (!review) throw new HttpError(404, 'Review not found.');
  if (reply && !review.old_reply) notifyUser(review.customer_id, { title: `${req.restaurant.name} replied to your review`, body: reply.slice(0, 120), url: `/orders/${req.params.id}` });
  notifyChange(review.customer_id);
  res.status(204).end();
});

kitchenRoutes.get('/menu', async (req, res) => {
  const [menu, deal] = await Promise.all([
    query(`SELECT ${MENU_COLUMNS} FROM menu_items WHERE restaurant_id = $1 ORDER BY id`, [req.restaurant.id]),
    query(`SELECT ${DEAL}, ${SPECIAL_ID} AS special_id, r.stamp_every, r.stamp_reward, r.faqs, r.min_order, r.auto_accept_minutes FROM restaurants r WHERE r.id = $1`, [req.restaurant.id]),
  ]);
  const { deal: offer, special_id, stamp_every, stamp_reward, faqs, min_order, auto_accept_minutes } = deal.rows[0];
  res.json({ ...req.restaurant, menu: menu.rows, deal: offer, special_id, stamp_every, stamp_reward, faqs, min_order, auto_accept_minutes });
});

/** Makes one dish today's special, shown first on the menu until midnight, or clears it with { id: null }. Owners only. */
kitchenRoutes.put('/special', async (req, res) => {
  const id = req.body?.id ?? null;
  if (id !== null && !isId(id)) throw new HttpError(400, 'Choose a dish.');
  const { rowCount } = await query(
    `UPDATE restaurants r SET special_item_id = $2, special_on = CASE WHEN $2::int IS NULL THEN NULL ELSE (now() AT TIME ZONE 'Asia/Kolkata')::date END
     WHERE r.id = $1 AND ($2::int IS NULL OR EXISTS (SELECT 1 FROM menu_items m WHERE m.id = $2 AND m.restaurant_id = r.id))`,
    [req.restaurant.id, id],
  );
  if (!rowCount) throw new HttpError(404, 'That dish is not on your menu.');
  notifyChange();
  res.status(204).end();
});

kitchenRoutes.put('/deal', async (req, res) => {
  const deal = await readDeal(pool, req.body, req.restaurant.id);
  await query('UPDATE restaurants SET deal_kind = $1, deal_amount = $2, deal_max = $3, deal_min = $4, deal_dish_id = $5, deal_from = $6, deal_until = $7 WHERE id = $8', [...deal, req.restaurant.id]);
  notifyChange();
  res.status(204).end();
});

/** The stamp card: every Nth order from a customer gets money off, from the owner's payout. Owners only. */
const MAX_FAQS = 8;
/** Replaces the restaurant's questions and answers. Each question 5 to 120 characters, each answer 2 to 300. */
function readFaqs(body) {
  const list = body?.faqs;
  if (!Array.isArray(list) || list.length > MAX_FAQS) throw new HttpError(400, `Add up to ${MAX_FAQS} questions.`);
  return list.map((f, i) => {
    const [q, a] = [text(f?.q), text(f?.a)].map((s) => s.replace(/\s+/g, ' '));
    if (q.length < 5 || q.length > 120) throw new HttpError(400, `Write question ${i + 1} in 5 to 120 characters.`);
    if (a.length < 2 || a.length > 300) throw new HttpError(400, `Write the answer to question ${i + 1} in 2 to 300 characters.`);
    return { q, a };
  });
}

kitchenRoutes.put('/min-order', async (req, res) => {
  const amount = req.body?.amount === null ? null : readInt(req.body?.amount, 'The minimum order', 50, 1000);
  await query('UPDATE restaurants SET min_order = $1 WHERE id = $2', [amount, req.restaurant.id]);
  notifyChange();
  res.status(204).end();
});

/** Every order is accepted as soon as it can be started, cooked in this many minutes. Null turns it off. */
kitchenRoutes.put('/auto-accept', async (req, res) => {
  const minutes = req.body?.minutes === null ? null : readInt(req.body?.minutes, 'The cooking time', 5, 90);
  await query('UPDATE restaurants SET auto_accept_minutes = $1 WHERE id = $2', [minutes, req.restaurant.id]);
  res.status(204).end();
});

kitchenRoutes.put('/faqs', async (req, res) => {
  await query('UPDATE restaurants SET faqs = $1 WHERE id = $2', [JSON.stringify(readFaqs(req.body)), req.restaurant.id]);
  notifyChange();
  res.status(204).end();
});

kitchenRoutes.put('/stamps', async (req, res) => {
  await query('UPDATE restaurants SET stamp_every = $1, stamp_reward = $2 WHERE id = $3', [...readStampCard(req.body), req.restaurant.id]);
  notifyChange();
  res.status(204).end();
});

kitchenRoutes.post('/photos', receivePhoto);

kitchenRoutes.post('/items', async (req, res) => res.status(201).json(await addDish(req.restaurant.id, req.body)));
kitchenRoutes.post('/menu/import', async (req, res) => res.json(await importMenu(req.restaurant.id, req.body?.csv, req.body?.save === true)));
kitchenRoutes.post('/combos', async (req, res) => res.status(201).json(await addCombo(req.restaurant.id, req.body)));

kitchenRoutes.put('/items/:id', async (req, res) => {
  tellPriceDrop(await saveDish(req.params.id, req.body, req.restaurant.id));
  tellBackInStock(await backInStock(req.params.id));
  res.status(204).end();
});

kitchenRoutes.patch('/items/:id', async (req, res) => {
  await setDishAvailable(req.params.id, req.body?.is_available, req.restaurant.id, req.body?.hours ?? null);
  tellBackInStock(await backInStock(req.params.id));
  res.status(204).end();
});

kitchenRoutes.delete('/items/:id', async (req, res) => {
  await removeDish(req.params.id, req.restaurant.id);
  res.status(204).end();
});
