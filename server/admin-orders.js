import { Router } from 'express';
import { query, transaction } from './db.js';
import { offerToNearest } from './dispatch.js';
import { HttpError } from './errors.js';
import { isId, text } from './input.js';
import { notifyChange, notifyUser } from './live.js';
import { ACTIVE, ITEMS, KITCHEN_MESSAGES, MAX_CODE_ATTEMPTS, OFFERABLE, addEvent, cancelOrder, completeDelivery, lockAgent, lockOrder, requireDue } from './order-actions.js';
import { announceRescue, offerRescue } from './rescue.js';
import { trackingFor } from './tracking.js';

// Mounted inside the admin routes, which already require the admin role.
export const adminOrderRoutes = Router();

const FINISHED = ['delivered', 'cancelled'];
// For restaurants without their own login, or when one needs help. Pickup and delivery belong to the agent.
const PREVIOUS = { confirmed: 'placed', preparing: 'confirmed', ready: 'preparing' };

adminOrderRoutes.param('id', (req, res, next, id) => next(isId(id) ? undefined : new HttpError(404, 'Order not found.')));

adminOrderRoutes.get('/', async (req, res) => {
  const filter = req.query.status ?? 'active';
  const statuses = filter === 'active' ? ACTIVE : [filter];
  if (![...ACTIVE, ...FINISHED].includes(statuses[0])) throw new HttpError(400, 'Unknown order status.');
  // Work in progress is oldest first, so nobody is kept waiting; finished orders are newest first.
  const direction = FINISHED.includes(filter) ? 'DESC' : 'ASC';

  const [orders, counts] = await Promise.all([
    query(
      `SELECT o.id, o.status, o.address, o.area, o.note, o.payment_method, o.payment_status, o.gateway, o.total, o.wallet_used, o.cancel_reason, o.created_at,
         o.code_attempts >= $2 AS code_locked,
         r.name AS restaurant_name, r.area AS restaurant_area, c.name AS customer_name, c.phone AS customer_phone, o.recipient_name, o.recipient_phone, o.instructions, o.directions,
         a.name AS agent_name, a.phone AS agent_phone, f.name AS offered_name, o.offer_expires_at IS NOT NULL AS is_auto_offer, o.distance_km, o.ready_by, o.tip, o.scheduled_for, o.pickup, o.starts_at, coalesce(o.starts_at <= now(), TRUE) AS is_due, r.owner_id IS NOT NULL AS has_kitchen_login,
         r.lat AS restaurant_lat, r.lng AS restaurant_lng,
         ${ITEMS},
         ARRAY(SELECT u.name FROM order_rejections j JOIN users u ON u.id = j.agent_id
               WHERE j.order_id = o.id AND NOT j.missed ORDER BY j.created_at) AS rejected_by,
         ARRAY(SELECT u.name FROM order_rejections j JOIN users u ON u.id = j.agent_id
               WHERE j.order_id = o.id AND j.missed ORDER BY j.created_at) AS missed_by
       FROM orders o
       JOIN restaurants r ON r.id = o.restaurant_id
       JOIN users c ON c.id = o.customer_id
       LEFT JOIN users a ON a.id = o.agent_id
       LEFT JOIN users f ON f.id = o.offered_to
       WHERE o.status = ANY($1) ORDER BY o.id ${direction} LIMIT 100`,
      [statuses, MAX_CODE_ATTEMPTS],
    ),
    query('SELECT status, count(*)::int AS count FROM orders GROUP BY status'),
  ]);
  res.json({ orders: orders.rows, counts: Object.fromEntries(counts.rows.map((row) => [row.status, row.count])) });
});

adminOrderRoutes.get('/:id/tracking', async (req, res) => res.json(await trackingFor(req.params.id)));

adminOrderRoutes.post('/:id/status', async (req, res) => {
  const { status } = req.body ?? {};
  if (typeof status !== 'string' || !Object.hasOwn(PREVIOUS, status)) throw new HttpError(400, 'Choose confirmed, preparing or ready.');
  const customerId = await transaction(async (db) => {
    const order = await lockOrder(db, req.params.id);
    if (order.status !== PREVIOUS[status]) throw new HttpError(409, 'This order has already moved on. The list is now up to date.');
    requireDue(order);
    await db.query('UPDATE orders SET status = $1 WHERE id = $2', [status, order.id]);
    await addEvent(db, order.id, status, KITCHEN_MESSAGES[status]);
    if (status === 'confirmed') await offerToNearest(db, order.id);
    return order.customer_id;
  });
  notifyChange(customerId);
  res.status(204).end();
});

/** For when the customer cannot give the agent their code. */
adminOrderRoutes.post('/:id/complete', async (req, res) => {
  const { customerId, agentId, notes, sorry } = await transaction(async (db) => {
    const order = await lockOrder(db, req.params.id);
    if (order.status !== (order.pickup ? 'ready' : 'picked_up')) throw new HttpError(409, order.pickup ? 'Only a ready takeaway order can be marked as collected.' : 'Only an order that is on the way can be marked as delivered.');
    const { agentId, notes, sorry } = await completeDelivery(db, order.id);
    return { customerId: order.customer_id, agentId, notes, sorry };
  });
  notifyChange(customerId);
  if (sorry) notifyUser(customerId, sorry);
  notes.forEach((note) => notifyUser(agentId, note));
  res.status(204).end();
});

adminOrderRoutes.post('/:id/cancel', async (req, res) => {
  const reason = text(req.body?.reason);
  if (reason.length < 3 || reason.length > 200) throw new HttpError(400, 'Enter a reason the customer will understand.');
  const { customerId, rescued } = await transaction(async (db) => {
    const order = await lockOrder(db, req.params.id);
    if (!ACTIVE.includes(order.status)) throw new HttpError(409, 'This order is already finished.');
    await cancelOrder(db, order.id, reason);
    return { customerId: order.customer_id, rescued: await offerRescue(db, order) };
  });
  notifyChange(customerId);
  if (rescued) await announceRescue(req.params.id);
  res.status(204).end();
});

/** Offers the order to one agent, or to every online agent when agentId is null. Replaces an agent who has not picked up yet. */
adminOrderRoutes.post('/:id/offer', async (req, res) => {
  const { agentId } = req.body ?? {};
  if (agentId !== null && !isId(agentId)) throw new HttpError(400, 'Choose a delivery agent.');
  const customerId = await transaction(async (db) => {
    const order = await lockOrder(db, req.params.id);
    if (order.pickup) throw new HttpError(409, 'The customer is collecting this order, so it needs no agent.');
    if (!OFFERABLE.includes(order.status)) throw new HttpError(409, 'An agent can be chosen after confirming and before pickup.');
    if (agentId !== null) {
      const agent = await lockAgent(db, agentId);
      if (agent.isBusy) throw new HttpError(409, `${agent.name} already has a delivery.`);
      // A new direct offer replaces this agent's earlier rejection.
      await db.query('DELETE FROM order_rejections WHERE order_id = $1 AND agent_id = $2', [order.id, agent.id]);
    }
    await db.query(
      'UPDATE orders SET agent_id = NULL, agent_earning = 0, offered_to = $1, offer_expires_at = NULL, agent_lat = NULL, agent_lng = NULL, agent_seen_at = NULL WHERE id = $2',
      [agentId, order.id],
    );
    return order.customer_id;
  });
  notifyChange(customerId);
  res.status(204).end();
});
