import { Router } from 'express';
import { query, transaction } from './db.js';
import { HttpError } from './errors.js';
import { isId, text } from './input.js';

// Mounted inside the admin routes, which already require the admin role.
export const adminOrderRoutes = Router();

const ACTIVE = ['placed', 'confirmed', 'preparing', 'ready', 'picked_up'];
const FINISHED = ['delivered', 'cancelled'];
const OFFERABLE = ['confirmed', 'preparing', 'ready'];
// The admin runs the kitchen stages; pickup and delivery belong to the agent.
const STEPS = {
  confirmed: { from: 'placed', message: 'Order confirmed' },
  preparing: { from: 'confirmed', message: 'The kitchen is preparing your food' },
  ready: { from: 'preparing', message: 'Your food is ready for pickup' },
};

adminOrderRoutes.param('id', (req, res, next, id) => next(isId(id) ? undefined : new HttpError(404, 'Order not found.')));

adminOrderRoutes.get('/', async (req, res) => {
  const filter = req.query.status ?? 'active';
  const statuses = filter === 'active' ? ACTIVE : [filter];
  if (![...ACTIVE, ...FINISHED].includes(statuses[0])) throw new HttpError(400, 'Unknown order status.');
  // Work in progress is oldest first, so nobody is kept waiting; finished orders are newest first.
  const direction = FINISHED.includes(filter) ? 'DESC' : 'ASC';

  const [orders, counts] = await Promise.all([
    query(
      `SELECT o.id, o.status, o.address, o.area, o.note, o.payment_method, o.payment_status, o.total, o.cancel_reason, o.created_at,
         r.name AS restaurant_name, r.area AS restaurant_area, c.name AS customer_name, c.phone AS customer_phone,
         a.name AS agent_name, a.phone AS agent_phone, f.name AS offered_name,
         (SELECT json_agg(json_build_object('id', i.id, 'name', i.name, 'quantity', i.quantity) ORDER BY i.id)
          FROM order_items i WHERE i.order_id = o.id) AS items,
         ARRAY(SELECT u.name FROM order_rejections j JOIN users u ON u.id = j.agent_id
               WHERE j.order_id = o.id ORDER BY j.created_at) AS rejected_by
       FROM orders o
       JOIN restaurants r ON r.id = o.restaurant_id
       JOIN users c ON c.id = o.customer_id
       LEFT JOIN users a ON a.id = o.agent_id
       LEFT JOIN users f ON f.id = o.offered_to
       WHERE o.status = ANY($1) ORDER BY o.id ${direction} LIMIT 100`,
      [statuses],
    ),
    query('SELECT status, count(*)::int AS count FROM orders GROUP BY status'),
  ]);
  res.json({ orders: orders.rows, counts: Object.fromEntries(counts.rows.map((row) => [row.status, row.count])) });
});

/** Locks an order so two admins, or an admin and an agent, cannot change it at the same moment. */
async function lockOrder(db, id) {
  const { rows } = await db.query('SELECT id, status, agent_id FROM orders WHERE id = $1 FOR UPDATE', [id]);
  if (!rows[0]) throw new HttpError(404, 'Order not found.');
  return rows[0];
}

const addEvent = (db, orderId, status, message) =>
  db.query('INSERT INTO order_events (order_id, status, message) VALUES ($1, $2, $3)', [orderId, status, message]);

adminOrderRoutes.post('/:id/status', async (req, res) => {
  const { status } = req.body ?? {};
  if (typeof status !== 'string' || !Object.hasOwn(STEPS, status)) throw new HttpError(400, 'Choose confirmed, preparing or ready.');
  await transaction(async (db) => {
    const order = await lockOrder(db, req.params.id);
    if (order.status !== STEPS[status].from) throw new HttpError(409, 'This order has already moved on. The list is now up to date.');
    await db.query('UPDATE orders SET status = $1 WHERE id = $2', [status, order.id]);
    await addEvent(db, order.id, status, STEPS[status].message);
  });
  res.status(204).end();
});

adminOrderRoutes.post('/:id/cancel', async (req, res) => {
  const reason = text(req.body?.reason);
  if (reason.length < 3 || reason.length > 200) throw new HttpError(400, 'Enter a reason the customer will understand.');
  await transaction(async (db) => {
    const order = await lockOrder(db, req.params.id);
    if (!ACTIVE.includes(order.status)) throw new HttpError(409, 'This order is already finished.');
    await db.query(
      `UPDATE orders SET status = 'cancelled', cancel_reason = $1, offered_to = NULL,
         payment_status = CASE WHEN payment_status = 'paid' THEN 'refunded' ELSE payment_status END
       WHERE id = $2`,
      [reason, order.id],
    );
    await addEvent(db, order.id, 'cancelled', `Order cancelled: ${reason}`);
  });
  res.status(204).end();
});

/** Offers the order to one agent, or to every online agent when agentId is null. Replaces an agent who has not picked up yet. */
adminOrderRoutes.post('/:id/offer', async (req, res) => {
  const { agentId } = req.body ?? {};
  if (agentId !== null && !isId(agentId)) throw new HttpError(400, 'Choose a delivery agent.');
  await transaction(async (db) => {
    const order = await lockOrder(db, req.params.id);
    if (!OFFERABLE.includes(order.status)) throw new HttpError(409, 'An agent can be chosen after confirming and before pickup.');
    if (agentId !== null) {
      const { rows: [agent] } = await db.query("SELECT id, name, status FROM users WHERE id = $1 AND role = 'agent' FOR UPDATE", [agentId]);
      if (agent?.status !== 'active') throw new HttpError(409, 'This delivery agent is not approved.');
      const { rowCount } = await db.query('SELECT 1 FROM orders WHERE agent_id = $1 AND status = ANY($2)', [agent.id, ACTIVE]);
      if (rowCount) throw new HttpError(409, `${agent.name} already has a delivery.`);
      // A new direct offer replaces this agent's earlier rejection.
      await db.query('DELETE FROM order_rejections WHERE order_id = $1 AND agent_id = $2', [order.id, agent.id]);
    }
    await db.query('UPDATE orders SET agent_id = NULL, agent_earning = 0, offered_to = $1 WHERE id = $2', [agentId, order.id]);
  });
  res.status(204).end();
});
