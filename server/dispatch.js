import { CASH_LIMIT, cashInHand } from './cash.js';
import { query, transaction } from './db.js';
import { citySql, distanceKm } from './geo.js';
import { notifyChange } from './live.js';
import { sendNotifications, tellBackInStock, tellOrdersDue } from './notify.js';
import { backInStock, returnDishes } from './menu.js';
import { KITCHEN_MESSAGES, OFFERABLE, addEvent, lockOrder } from './order-actions.js';
import { remindToRate } from './reviews.js';
import { tellOpenAlerts } from './open-alerts.js';
import { checkPapers } from './documents.js';
import { learnNow } from './learned-eta.js';
import { onShift, shiftNow } from './shifts.js';
import { vehicleFits } from './schedule.js';

/** The kitchen accepts a locked order and starts cooking, ready in the given minutes. A new order is offered to an agent. */
export async function acceptOrder(db, order, minutes) {
  await db.query("UPDATE orders SET status = 'preparing', ready_by = now() + make_interval(mins => $1) WHERE id = $2", [minutes, order.id]);
  if (order.status === 'placed') {
    await addEvent(db, order.id, 'confirmed', KITCHEN_MESSAGES.confirmed);
    await offerToNearest(db, order.id);
  }
  await addEvent(db, order.id, 'preparing', KITCHEN_MESSAGES.preparing);
}

/** Accepts orders that can be started, for restaurants that accept every order, with their usual cooking time. */
export async function autoAcceptOrders() {
  const { rows } = await query(
    `SELECT o.id FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
     WHERE o.status = 'placed' AND r.auto_accept_minutes IS NOT NULL AND (o.starts_at IS NULL OR o.starts_at <= now()) ORDER BY o.id`,
  );
  for (const { id } of rows) {
    const customerId = await transaction(async (db) => {
      const order = await lockOrder(db, id);
      const { rows: [{ minutes }] } = await db.query('SELECT auto_accept_minutes AS minutes FROM restaurants WHERE id = $1', [order.restaurant_id]);
      if (order.status !== 'placed' || !minutes) return null;
      await acceptOrder(db, order, minutes);
      return order.customer_id;
    });
    if (customerId) notifyChange(customerId);
  }
  return rows.length;
}

/** Dishes sold out for a while come back when their time is up, and customers who asked are told. */
export async function bringBackDishes() {
  const ids = await returnDishes();
  for (const id of ids) tellBackInStock(await backInStock(id));
  if (ids.length) notifyChange();
  return ids.length;
}

export const OFFER_SECONDS = 45;
const CHECK_EVERY_MS = 2000;
// Any fixed number: it only has to be the same for every dispatch.
const DISPATCH_LOCK = 755_001;

/**
 * Offers an order to the nearest free agent for a short time. When everyone has been asked, or
 * nobody is free, it opens to all online agents. The caller must hold the order's lock.
 */
export async function offerToNearest(db, orderId) {
  // One at a time, so two orders cannot pick the same agent.
  await db.query('SELECT pg_advisory_xact_lock($1)', [DISPATCH_LOCK]);
  const { rows: [restaurant] } = await db.query(
    `SELECT r.lat, r.lng, ${citySql('r.lat', 'r.lng')} AS city, o.payment_method, o.pickup, o.distance_km FROM orders o JOIN restaurants r ON r.id = o.restaurant_id WHERE o.id = $1`, [orderId],
  );
  const { rows: agents } = await db.query(
    `SELECT u.id, u.lat, u.lng, ${onShift('u.id', '$4')} AS on_shift FROM users u CROSS JOIN (SELECT $6::numeric AS distance_km) o
     WHERE u.role = 'agent' AND u.status = 'active' AND u.is_online AND NOT coalesce(u.break_until > now(), FALSE) AND u.city IS NOT DISTINCT FROM $5 AND ${vehicleFits('u', 'o')}
       AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.id <> $1 AND o.status NOT IN ('delivered', 'cancelled') AND u.id IN (o.agent_id, o.offered_to))
       AND NOT EXISTS (SELECT 1 FROM order_rejections j WHERE j.order_id = $1 AND j.agent_id = u.id)
       AND ($2 <> 'cod' OR ${cashInHand('u.id')} < $3)
     ORDER BY u.id`,
    [orderId, restaurant.payment_method, CASH_LIMIT, shiftNow()?.key ?? null, restaurant.city, restaurant.distance_km],
  );
  if (restaurant.pickup) return;
  // Agents who have not said where they are come last.
  const far = (agent) => distanceKm(agent, restaurant) ?? Infinity;
  // Agents on a booked shift come first.
  const onShiftNow = agents.filter((agent) => agent.on_shift);
  const nearest = (onShiftNow.length ? onShiftNow : agents).reduce((best, agent) => (!best || far(agent) < far(best) ? agent : best), null);
  await db.query(
    `UPDATE orders SET offered_to = $1, offer_expires_at = CASE WHEN $1::int IS NULL THEN NULL ELSE now() + make_interval(secs => $2) END WHERE id = $3`,
    [nearest?.id ?? null, OFFER_SECONDS, orderId],
  );
}

/** Passes on every offer whose time has run out. */
export async function passOnExpiredOffers() {
  const { rows } = await query('SELECT id FROM orders WHERE offer_expires_at <= now() ORDER BY id');
  for (const { id } of rows) {
    await transaction(async (db) => {
      // Checked again under the lock, because the agent may have answered in the meantime.
      const { rows: [order] } = await db.query(
        'SELECT id, status, agent_id, offered_to FROM orders WHERE id = $1 AND offer_expires_at <= now() FOR UPDATE', [id],
      );
      if (!order) return;
      if (order.agent_id || !order.offered_to || !OFFERABLE.includes(order.status)) {
        await db.query('UPDATE orders SET offer_expires_at = NULL WHERE id = $1', [id]);
        return;
      }
      await db.query('INSERT INTO order_rejections (order_id, agent_id, missed) VALUES ($1, $2, TRUE) ON CONFLICT DO NOTHING', [id, order.offered_to]);
      await offerToNearest(db, id);
    });
  }
  if (rows.length) notifyChange();
}

let checkedUntil = null;

/** Tells everyone when an order booked for later can be started. */
export async function announceDueOrders() {
  const { rows: [{ now, due }] } = await query(
    // As text, because a JavaScript date drops the microseconds and an order could then be announced twice.
    "SELECT now()::text AS now, ARRAY(SELECT id FROM orders WHERE status = 'placed' AND starts_at > $1::timestamptz AND starts_at <= now()) AS due", [checkedUntil],
  );
  checkedUntil = now;
  if (due.length) {
    notifyChange();
    await tellOrdersDue(due);
  }
  return due.length > 0;
}

/** Checks for expired offers, booked orders and new notifications until the app stops. Offers are timed in the database, so a restart loses nothing. */
export function startDispatch() {
  const check = async () => {
    try { await passOnExpiredOffers(); } catch (err) { console.error('Could not pass on expired offers:', err.message); }
    try { await announceDueOrders(); } catch (err) { console.error('Could not check booked orders:', err.message); }
    try { await autoAcceptOrders(); } catch (err) { console.error('Could not accept orders automatically:', err.message); }
    try { await bringBackDishes(); } catch (err) { console.error('Could not bring back sold-out dishes:', err.message); }
    // Loaded here, not imported at the top: lunch plans need orders.js, which needs auth.js, which needs this file.
    try { await (await import('./lunch-plans.js')).placeLunches(); } catch (err) { console.error('Could not place lunch orders:', err.message); }
    try { await learnNow(); } catch (err) { console.error('Could not work out delivery times:', err.message); }
    try { await checkPapers(goOffline); } catch (err) { console.error('Could not check agents\' documents:', err.message); }
    try { await tellOpenAlerts(); } catch (err) { console.error('Could not tell customers a restaurant opened:', err.message); }
    try { await remindToRate(); } catch (err) { console.error('Could not send rating reminders:', err.message); }
    try { await (await import('./day-summary.js')).sendDaySummary(); } catch (err) { console.error('Could not send the day summary:', err.message); }
    try { await sendNotifications(); } catch (err) { console.error('Could not send notifications:', err.message); }
    setTimeout(check, CHECK_EVERY_MS).unref();
  };
  check();
}

/** Takes an agent offline, forgets where they are and ends the offers waiting for their answer. */
export async function goOffline(agentId) {
  await query('UPDATE users SET is_online = FALSE, lat = NULL, lng = NULL, break_until = NULL WHERE id = $1', [agentId]);
  await query('UPDATE orders SET offer_expires_at = now() WHERE offered_to = $1 AND offer_expires_at IS NOT NULL', [agentId]);
}
