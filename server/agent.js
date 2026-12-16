import { Router } from 'express';
import { requireRole } from './auth.js';
import { query, transaction } from './db.js';
import { HttpError } from './errors.js';
import { isId, text } from './input.js';
import { notifyChange } from './live.js';
import { ACTIVE, AGENT_EARNING, MAX_CODE_ATTEMPTS, OFFERABLE, addEvent, completeDelivery, lockAgent, lockOrder } from './order-actions.js';
import { agentRating } from './reviews.js';
import { planRoute, saveLocation, trackingFor } from './tracking.js';

export const agentRoutes = Router();
agentRoutes.use(requireRole('agent'), (req, res, next) => {
  if (req.user.status !== 'active') throw new HttpError(403, 'An admin has not approved your account yet.');
  next();
});
agentRoutes.param('id', (req, res, next, id) => next(isId(id) ? undefined : new HttpError(404, 'Order not found.')));

const TODAY = "date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'";
const itemsJson = `(SELECT json_agg(json_build_object('id', i.id, 'name', i.name, 'quantity', i.quantity) ORDER BY i.id)
  FROM order_items i WHERE i.order_id = o.id) AS items`;

agentRoutes.get('/', async (req, res) => {
  const me = req.user.id;
  const [agent, delivery, history, earnings] = await Promise.all([
    query(`SELECT is_online, ${agentRating('users.id')} AS rating FROM users WHERE id = $1`, [me]),
    query(
      `SELECT o.id, o.status, o.address, o.area, o.lat, o.lng, o.note, o.payment_method, o.total, o.agent_earning,
         o.code_attempts >= $3 AS code_locked, r.name AS restaurant_name, r.area AS restaurant_area,
         c.name AS customer_name, c.phone AS customer_phone, ${itemsJson}
       FROM orders o JOIN restaurants r ON r.id = o.restaurant_id JOIN users c ON c.id = o.customer_id
       WHERE o.agent_id = $1 AND o.status = ANY($2)`,
      [me, ACTIVE, MAX_CODE_ATTEMPTS],
    ),
    query(
      `SELECT o.id, o.area, o.agent_earning, o.delivered_at, r.name AS restaurant_name
       FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
       WHERE o.agent_id = $1 AND o.status = 'delivered' ORDER BY o.delivered_at DESC LIMIT 20`,
      [me],
    ),
    query(
      `SELECT coalesce(sum(agent_earning), 0)::int AS total, count(*)::int AS deliveries,
         coalesce(sum(agent_earning) FILTER (WHERE delivered_at >= ${TODAY}), 0)::int AS today,
         count(*) FILTER (WHERE delivered_at >= ${TODAY})::int AS today_deliveries
       FROM orders WHERE agent_id = $1 AND status = 'delivered'`,
      [me],
    ),
  ]);

  const { is_online, rating } = agent.rows[0];
  // The customer's name, phone and full address stay hidden until the agent accepts.
  const offers = is_online && !delivery.rows.length
    ? await query(
      `SELECT o.id, o.status, o.area, o.payment_method, o.total, r.name AS restaurant_name, r.area AS restaurant_area,
         o.offered_to IS NOT NULL AS is_direct, $3::int AS earning, ${itemsJson}
       FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
       WHERE o.status = ANY($2) AND o.agent_id IS NULL AND (o.offered_to IS NULL OR o.offered_to = $1)
         AND NOT EXISTS (SELECT 1 FROM order_rejections j WHERE j.order_id = o.id AND j.agent_id = $1)
       ORDER BY is_direct DESC, o.id LIMIT 20`,
      [me, OFFERABLE, AGENT_EARNING],
    )
    : { rows: [] };
  const [current] = delivery.rows;
  if (current) current.tracking = await trackingFor(current.id);
  res.json({ is_online, rating, delivery: current ?? null, offers: offers.rows, history: history.rows, earnings: earnings.rows[0] });
});

agentRoutes.put('/online', async (req, res) => {
  const { online } = req.body ?? {};
  if (typeof online !== 'boolean') throw new HttpError(400, 'Choose online or offline.');
  await query("UPDATE users SET is_online = $1 WHERE id = $2 AND status = 'active'", [online, req.user.id]);
  notifyChange();
  res.status(204).end();
});

/** Locks an order that is still on offer to this agent. */
async function lockOffer(db, orderId, agentId) {
  const order = await lockOrder(db, orderId);
  const onOffer = OFFERABLE.includes(order.status) && !order.agent_id && (!order.offered_to || order.offered_to === agentId);
  if (!onOffer) throw new HttpError(409, 'This order is no longer available.');
  return order;
}

agentRoutes.post('/orders/:id/accept', async (req, res) => {
  const customerId = await transaction(async (db) => {
    const order = await lockOffer(db, req.params.id, req.user.id);
    const agent = await lockAgent(db, req.user.id);
    if (!agent.is_online) throw new HttpError(409, 'Go online to accept orders.');
    if (agent.isBusy) throw new HttpError(409, 'Finish your current delivery first.');
    await db.query('UPDATE orders SET agent_id = $1, offered_to = NULL, agent_earning = $2 WHERE id = $3', [agent.id, AGENT_EARNING, order.id]);
    return order.customer_id;
  });
  notifyChange(customerId);
  // Tried again here in case the routing service was down when the order was placed.
  planRoute(req.params.id);
  res.status(204).end();
});

agentRoutes.put('/orders/:id/location', async (req, res) => {
  await saveLocation(req.params.id, req.user.id, req.body);
  res.status(204).end();
});

agentRoutes.post('/orders/:id/reject', async (req, res) => {
  const customerId = await transaction(async (db) => {
    const order = await lockOffer(db, req.params.id, req.user.id);
    await db.query('INSERT INTO order_rejections (order_id, agent_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [order.id, req.user.id]);
    // After a direct offer is rejected, the order opens to every other agent.
    await db.query('UPDATE orders SET offered_to = NULL WHERE id = $1', [order.id]);
    return order.customer_id;
  });
  notifyChange(customerId);
  res.status(204).end();
});

async function lockMyDelivery(db, orderId, agentId, status, message) {
  const order = await lockOrder(db, orderId);
  if (order.agent_id !== agentId) throw new HttpError(404, 'This is not your delivery. It may have been given to someone else.');
  if (order.status !== status) throw new HttpError(409, message);
  return order;
}

agentRoutes.post('/orders/:id/pickup', async (req, res) => {
  const customerId = await transaction(async (db) => {
    const order = await lockMyDelivery(db, req.params.id, req.user.id, 'ready', 'The order is not ready for pickup.');
    await db.query("UPDATE orders SET status = 'picked_up' WHERE id = $1", [order.id]);
    await addEvent(db, order.id, 'picked_up', 'Your order is on the way');
    return order.customer_id;
  });
  notifyChange(customerId);
  res.status(204).end();
});

agentRoutes.post('/orders/:id/deliver', async (req, res) => {
  const code = text(req.body?.code);
  if (!/^\d{4}$/.test(code)) throw new HttpError(400, 'Enter the 4-digit code from the customer.');
  const locked = 'Too many wrong codes. Ask an admin to complete this delivery.';
  // Returned, not thrown, so a wrong attempt is saved instead of rolled back.
  const { problem, customerId } = await transaction(async (db) => {
    const order = await lockMyDelivery(db, req.params.id, req.user.id, 'picked_up', 'Pick up the order first.');
    if (order.code_attempts >= MAX_CODE_ATTEMPTS) return { problem: locked };
    if (order.delivery_code !== code) {
      await db.query('UPDATE orders SET code_attempts = code_attempts + 1 WHERE id = $1', [order.id]);
      const left = MAX_CODE_ATTEMPTS - order.code_attempts - 1;
      return { problem: left ? `That code is wrong. ${left} ${left === 1 ? 'try' : 'tries'} left.` : locked, customerId: order.customer_id };
    }
    await completeDelivery(db, order.id);
    return { customerId: order.customer_id };
  });
  notifyChange(customerId);
  if (problem) throw new HttpError(409, problem);
  res.status(204).end();
});
