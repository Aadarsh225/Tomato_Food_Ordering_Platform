import { createHash } from 'node:crypto';
import { Router } from 'express';
import { pool, query } from './db.js';
import { HttpError } from './errors.js';
import { isId, readInt } from './input.js';
import { notifyChange, notifyUser } from './live.js';
import { findAddress, placeOrder } from './orders.js';
import { priceCart } from './pricing.js';
import { planRoute } from './tracking.js';

export const MAX_PLANS = 3;
/** Lunch can come at these half-hours, India time. */
export const LUNCH_TIMES = ['11:30', '12:00', '12:30', '13:00', '13:30', '14:00', '14:30', '15:00'];
/** How long before lunch the order is placed, as a booked delivery, so the kitchen knows in good time. */
const LEAD = '2 hours';
const indiaTime = (at) => `(${at} AT TIME ZONE 'Asia/Kolkata')`;
const TODAY = indiaTime('now()');

export const lunchPlanRoutes = Router();

const PLANS = `
  SELECT p.id, p.restaurant_id, r.name AS restaurant_name, p.menu_item_id, m.name AS dish_name, m.price, p.quantity, p.address_id, a.label AS address_label,
    p.weekdays, to_char(p.deliver_at, 'HH24:MI') AS time, p.paused, to_char(p.skip_on, 'YYYY-MM-DD') AS skip_on, p.last_order_id, p.last_error,
    to_char(p.last_run_on, 'YYYY-MM-DD') AS last_run_on,
    -- The next day it will come: the first day from today that is one of its weekdays, is not skipped, and has not been ordered yet.
    (SELECT to_char(d, 'YYYY-MM-DD') FROM generate_series(${TODAY}::date, ${TODAY}::date + 7, interval '1 day') d
     WHERE extract(isodow FROM d) = ANY(p.weekdays) AND d::date IS DISTINCT FROM p.skip_on
       AND (d::date > ${TODAY}::date OR (p.last_run_on IS DISTINCT FROM d::date AND ${TODAY}::time < p.deliver_at - interval '${LEAD}'))
     ORDER BY d LIMIT 1) AS next_on
  FROM lunch_plans p JOIN restaurants r ON r.id = p.restaurant_id JOIN menu_items m ON m.id = p.menu_item_id JOIN addresses a ON a.id = p.address_id`;

lunchPlanRoutes.get('/', async (req, res) => {
  const { rows } = await query(`${PLANS} WHERE p.customer_id = $1 ORDER BY p.id`, [req.user.id]);
  res.json({ plans: rows, times: LUNCH_TIMES });
});

lunchPlanRoutes.post('/', async (req, res) => {
  const { restaurantId, itemId, addressId, weekdays, time } = req.body ?? {};
  const quantity = readInt(req.body?.quantity ?? 1, 'The quantity', 1, 5);
  if (!Array.isArray(weekdays) || !weekdays.length || weekdays.length > 7 || new Set(weekdays).size !== weekdays.length || !weekdays.every((d) => Number.isInteger(d) && d >= 1 && d <= 7)) {
    throw new HttpError(400, 'Choose the days you want lunch.');
  }
  if (!LUNCH_TIMES.includes(time)) throw new HttpError(400, 'Choose a lunch time.');
  if (!await findAddress(pool, addressId, req.user.id)) throw new HttpError(400, 'Choose a delivery address.');
  if (!isId(restaurantId) || !isId(itemId)) throw new HttpError(400, 'Choose a dish.');
  const { rows: [dish] } = await query('SELECT id FROM menu_items WHERE id = $1 AND restaurant_id = $2', [itemId, restaurantId]);
  if (!dish) throw new HttpError(400, 'Choose a dish.');
  const { rows: [{ count }] } = await query('SELECT count(*)::int FROM lunch_plans WHERE customer_id = $1', [req.user.id]);
  if (count >= MAX_PLANS) throw new HttpError(409, `You can have up to ${MAX_PLANS} lunch plans.`);
  const { rows: [{ id }] } = await query(
    'INSERT INTO lunch_plans (customer_id, restaurant_id, menu_item_id, quantity, address_id, weekdays, deliver_at) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id',
    [req.user.id, restaurantId, itemId, quantity, addressId, [...weekdays].sort(), time],
  );
  notifyChange(req.user.id);
  res.status(201).json({ id });
});

/** Pause or resume, or skip one day: { paused } or { skip: 'YYYY-MM-DD' | null }. */
lunchPlanRoutes.patch('/:id', async (req, res) => {
  const { paused, skip } = req.body ?? {};
  if (!isId(req.params.id)) throw new HttpError(404, 'Lunch plan not found.');
  let change;
  if (typeof paused === 'boolean') change = query('UPDATE lunch_plans SET paused = $3 WHERE id = $1 AND customer_id = $2', [req.params.id, req.user.id, paused]);
  else if (skip === null) change = query('UPDATE lunch_plans SET skip_on = NULL WHERE id = $1 AND customer_id = $2', [req.params.id, req.user.id]);
  else if (typeof skip === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(skip) && !Number.isNaN(Date.parse(skip))) {
    change = query(`UPDATE lunch_plans SET skip_on = $3 WHERE id = $1 AND customer_id = $2 AND $3::date BETWEEN ${TODAY}::date AND ${TODAY}::date + 7`, [req.params.id, req.user.id, skip]);
  } else throw new HttpError(400, 'Choose to pause, resume or skip a day.');
  if (!(await change).rowCount) throw new HttpError(404, 'Lunch plan not found.');
  notifyChange(req.user.id);
  res.status(204).end();
});

lunchPlanRoutes.delete('/:id', async (req, res) => {
  if (!isId(req.params.id)) throw new HttpError(404, 'Lunch plan not found.');
  const { rowCount } = await query('DELETE FROM lunch_plans WHERE id = $1 AND customer_id = $2', [req.params.id, req.user.id]);
  if (!rowCount) throw new HttpError(404, 'Lunch plan not found.');
  notifyChange(req.user.id);
  res.status(204).end();
});

/**
 * For the background loop: places today's lunch orders two hours ahead, as booked deliveries paid from the wallet.
 * Each plan is tried once a day; when it cannot be placed, the customer is told why.
 */
export async function placeLunches(now = new Date()) {
  const TODAY = indiaTime('$1::timestamptz');
  // Claimed first, so two servers, or a slow loop, never order the same lunch twice.
  const { rows } = await query(
    `UPDATE lunch_plans p SET last_run_on = ${TODAY}::date, last_order_id = NULL, last_error = NULL
     WHERE NOT p.paused AND extract(isodow FROM ${TODAY}) = ANY(p.weekdays) AND p.skip_on IS DISTINCT FROM ${TODAY}::date
       AND p.last_run_on IS DISTINCT FROM ${TODAY}::date AND ${TODAY}::time >= p.deliver_at - interval '${LEAD}' AND ${TODAY}::time < p.deliver_at
     RETURNING p.id, p.customer_id, p.restaurant_id, p.menu_item_id, p.quantity, p.address_id, to_char(p.last_run_on, 'YYYY-MM-DD') AS day,
       ((${TODAY}::date + p.deliver_at) AT TIME ZONE 'Asia/Kolkata') AS deliver_at`,
    [now],
  );
  for (const plan of rows) await placeLunch(plan, now);
}

async function placeLunch(plan, now) {
  const { rows: [names] } = await query('SELECT r.name AS restaurant, m.name AS dish FROM restaurants r, menu_items m WHERE r.id = $1 AND m.id = $2', [plan.restaurant_id, plan.menu_item_id]);
  const time = plan.deliver_at.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
  const body = {
    restaurantId: plan.restaurant_id, items: [{ id: plan.menu_item_id, quantity: plan.quantity }], addressId: plan.address_id,
    scheduledFor: plan.deliver_at.toISOString(), useWallet: true, paymentMethod: 'online',
    // The same plan and day always give the same request, so it can never become two orders.
    requestId: createHash('md5').update(`lunch-${plan.id}-${plan.day}`).digest('hex'),
  };
  try {
    const address = await findAddress(pool, plan.address_id, plan.customer_id);
    const bill = await priceCart(pool, body, address, plan.customer_id);
    if (bill.unavailable.length) throw new HttpError(409, `${names.dish} is not available today.`);
    if (bill.total > 0) throw new HttpError(409, `Lunch costs ₹${bill.total + bill.wallet_used} and your wallet has ₹${bill.wallet_balance}. Add money to your wallet for the next one.`);
    const { id } = await placeOrder(plan.customer_id, { ...body, total: 0 }, now.getTime());
    await query('UPDATE lunch_plans SET last_order_id = $2 WHERE id = $1', [plan.id, id]);
    notifyUser(plan.customer_id, { title: `Lunch is ordered: ${names.dish}`, body: `From ${names.restaurant}, arriving at ${time}. Paid ₹${bill.wallet_used} from your wallet.`, url: `/orders/${id}` });
    planRoute(id);
  } catch (err) {
    if (!(err instanceof HttpError)) console.error('Could not place a lunch order:', err.message);
    const reason = err instanceof HttpError ? err.message : 'Something went wrong on our side.';
    await query('UPDATE lunch_plans SET last_error = $2 WHERE id = $1', [plan.id, reason]);
    notifyUser(plan.customer_id, { title: "Today's lunch could not be ordered", body: `${names.dish} from ${names.restaurant}: ${reason}`, url: '/account#lunch' });
  }
  notifyChange(plan.customer_id);
}
