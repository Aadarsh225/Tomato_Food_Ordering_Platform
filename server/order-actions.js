import { HttpError } from './errors.js';
import { payIncentives } from './incentives.js';
import { addEntry, rewardInvite } from './wallet.js';

export const ACTIVE = ['placed', 'confirmed', 'preparing', 'ready', 'picked_up'];
/** Stages at which a delivery agent can be found or changed. */
export const OFFERABLE = ['confirmed', 'preparing', 'ready'];
export const MAX_CODE_ATTEMPTS = 5;
export const REJECT_REASONS = ['The kitchen is too busy', 'A dish has run out', 'The restaurant is closing'];
export const KITCHEN_MESSAGES = {
  confirmed: 'Order confirmed',
  preparing: 'The kitchen is preparing your food',
  ready: 'Your food is ready for pickup',
};

/** SQL for an order's dishes. Each name includes its choices, as in "Margherita (Large, Olives)". */
export const ITEMS = `(SELECT json_agg(json_build_object('id', i.id, 'dish_id', i.menu_item_id, 'dish', i.name, 'price', i.price, 'quantity', i.quantity, 'is_veg', i.is_veg,
    'name', i.name || coalesce(' (' || nullif(concat_ws(', ', i.size, nullif(array_to_string(i.addons, ', '), '')), '') || ')', '')) ORDER BY i.id)
  FROM order_items i WHERE i.order_id = o.id) AS items`;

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
  const { rows: [agent] } = await db.query("SELECT id, name, status, is_online FROM users WHERE id = $1 AND role = 'agent' FOR UPDATE", [id]);
  if (agent?.status !== 'active') throw new HttpError(409, 'This delivery agent is not approved.');
  const { rowCount } = await db.query('SELECT 1 FROM orders WHERE agent_id = $1 AND status = ANY($2)', [id, ACTIVE]);
  return { ...agent, isBusy: rowCount > 0 };
}

export const addEvent = (db, orderId, status, message) =>
  db.query('INSERT INTO order_events (order_id, status, message) VALUES ($1, $2, $3)', [orderId, status, message]);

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
  return payIncentives(db, orderId);
}
