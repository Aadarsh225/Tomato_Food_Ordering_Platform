import { HttpError } from './errors.js';
import { payIncentives } from './incentives.js';
import { addEntry, rewardInvite } from './wallet.js';

export const ACTIVE = ['placed', 'confirmed', 'preparing', 'ready', 'picked_up'];
/** Stages at which a delivery agent can be found or changed. */
export const OFFERABLE = ['confirmed', 'preparing', 'ready'];
export const MAX_CODE_ATTEMPTS = 5;
/** A delivery more than this many minutes past its promised time earns the customer LATE_CREDIT rupees. */
export const LATE_MINUTES = 10;
export const LATE_CREDIT = 50;
export const IS_LATE = `o.delivered_at > o.promised_by + interval '${LATE_MINUTES} minutes'`;
/** Cash orders a customer may refuse at the door before they have to pay online. */
export const COD_REFUSAL_LIMIT = 2;
export const REJECT_REASONS = ['The kitchen is too busy', 'A dish has run out', 'The restaurant is closing'];
export const KITCHEN_MESSAGES = {
  confirmed: 'Order confirmed',
  preparing: 'The kitchen is preparing your food',
  ready: 'Your food is ready for pickup',
};

/** SQL for an order's dishes. Each name includes its choices, as in "Margherita (Large, Olives)". */
export const ITEMS = `(SELECT json_agg(json_build_object('id', i.id, 'dish_id', i.menu_item_id, 'dish', i.name, 'price', i.price, 'quantity', i.quantity, 'is_veg', i.is_veg, 'is_egg', i.is_egg, 'ran_out', i.ran_out, 'note', i.note,
    'name', i.name || coalesce(' (' || nullif(concat_ws(', ', i.size, i.spice, nullif(array_to_string(i.addons, ', '), '')), '') || ')', '')) ORDER BY i.id)
  FROM order_items i WHERE i.order_id = o.id) AS items`;
/** SQL: the notes the restaurant sent the customer about order `o`, oldest first. */
export const KITCHEN_NOTES = "(SELECT coalesce(json_agg(json_build_object('text', n.text, 'at', n.created_at) ORDER BY n.id), '[]') FROM kitchen_notes n WHERE n.order_id = o.id) AS kitchen_notes";

/** Refuses to start an order that was booked for later. */
export function requireDue(order) {
  if (order.starts_at > new Date()) throw new HttpError(409, `This order is booked for later. It can be started from ${order.starts_at.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })}.`);
}

// Always lock the order before the agent, so two transactions cannot wait on each other.

/** Locks an order so nobody else can change it until the transaction ends. */
export async function lockOrder(db, id) {
  const { rows } = await db.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [id]);
  if (!rows[0]) throw new HttpError(404, 'Order not found.');
  return rows[0];
}

/** Locks an agent and reports whether they already have a delivery. */
export async function lockAgent(db, id) {
  const { rows: [agent] } = await db.query("SELECT id, name, status, is_online, city, vehicle, coalesce(break_until > now(), FALSE) AS on_break FROM users WHERE id = $1 AND role = 'agent' FOR UPDATE", [id]);
  if (agent?.status !== 'active') throw new HttpError(409, 'This delivery agent is not approved.');
  const { rowCount } = await db.query('SELECT 1 FROM orders WHERE agent_id = $1 AND status = ANY($2)', [id, ACTIVE]);
  return { ...agent, isBusy: rowCount > 0 };
}

export const addEvent = (db, orderId, status, message) =>
  db.query('INSERT INTO order_events (order_id, status, message) VALUES ($1, $2, $3)', [orderId, status, message]);

/**
 * Takes the dishes the customer agreed to drop off the order and puts what they paid for them in their wallet: each
 * dish's share of the food after discounts, plus its tax. Delivery and fees stay, as the order still comes.
 */
export async function removeRanOut(db, order) {
  const { rows: [{ removed, left }] } = await db.query(
    `SELECT coalesce(sum(price * quantity) FILTER (WHERE ran_out = 'waiting'), 0)::int AS removed, count(*) FILTER (WHERE ran_out IS NULL)::int AS left
     FROM order_items WHERE order_id = $1`,
    [order.id],
  );
  if (!removed) throw new HttpError(409, 'There is nothing to remove from this order.');
  if (!left) throw new HttpError(409, 'Every dish in this order has run out, so it can only be cancelled.');
  const food = order.subtotal - order.deal_discount - order.discount - order.gold_discount + order.tax;
  const refund = Math.round((removed * food) / order.subtotal);
  await db.query("UPDATE order_items SET ran_out = 'removed' WHERE order_id = $1 AND ran_out = 'waiting'", [order.id]);
  await db.query('UPDATE orders SET items_refund = items_refund + $1 WHERE id = $2', [refund, order.id]);
  if (refund > 0) await addEntry(db, order.customer_id, refund, 'refund', order.id);
  return refund;
}

/** A Razorpay payment is sent back by payments.js. Anything else that was paid goes to the customer's wallet. */
export async function cancelOrder(db, orderId, reason) {
  const { rows: [order] } = await db.query(
    `SELECT customer_id, wallet_used + CASE WHEN payment_status = 'paid' AND gateway IS DISTINCT FROM 'razorpay' THEN total ELSE 0 END AS refund
     FROM orders WHERE id = $1`,
    [orderId],
  );
  if (order.refund) await addEntry(db, order.customer_id, order.refund, 'refund', orderId);
  await db.query(
    `UPDATE orders SET status = 'cancelled', cancel_reason = $1, offered_to = NULL, offer_expires_at = NULL, agent_lat = NULL, agent_lng = NULL, agent_seen_at = NULL,
       payment_status = CASE WHEN payment_status = 'paid' AND gateway = 'razorpay' THEN 'refund_due' WHEN payment_status = 'paid' THEN 'refunded' ELSE payment_status END
     WHERE id = $2`,
    [reason, orderId],
  );
  await addEvent(db, orderId, 'cancelled', 'Order cancelled');
}

export async function completeDelivery(db, orderId) {
  // The agent is now at the customer's door, which decides what is offered to them next.
  await db.query(
    'UPDATE users SET lat = o.lat, lng = o.lng FROM orders o WHERE o.id = $1 AND users.id = o.agent_id AND users.is_online AND o.lat IS NOT NULL',
    [orderId],
  );
  await db.query(
    `UPDATE orders SET status = 'delivered', payment_status = 'paid', delivered_at = now(), agent_lat = NULL, agent_lng = NULL, agent_seen_at = NULL WHERE id = $1`,
    [orderId],
  );
  await addEvent(db, orderId, 'delivered', 'Order delivered');
  await rewardInvite(db, orderId);
  const { rows: [late] } = await db.query(`SELECT o.customer_id FROM orders o WHERE o.id = $1 AND ${IS_LATE}`, [orderId]);
  const sorry = late && await addEntry(db, late.customer_id, LATE_CREDIT, 'late', orderId)
    ? { title: 'Sorry your order was late', body: `It arrived more than ${LATE_MINUTES} minutes after the time we promised, so ₹${LATE_CREDIT} is in your wallet.`, url: `/orders/${orderId}` }
    : null;
  return { ...await payIncentives(db, orderId), sorry };
}
