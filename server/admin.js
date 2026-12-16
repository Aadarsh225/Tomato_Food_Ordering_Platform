import { Router } from 'express';
import { adminOrderRoutes } from './admin-orders.js';
import { requireRole } from './auth.js';
import { query, transaction } from './db.js';
import { HttpError } from './errors.js';
import { isId } from './input.js';
import { disconnectUser, notifyAccount, notifyChange } from './live.js';
import { agentRating } from './reviews.js';

export const adminRoutes = Router();
adminRoutes.use(requireRole('admin'));
adminRoutes.use('/orders', adminOrderRoutes);

const agentColumns = `id, name, email, phone, vehicle, status, is_online, created_at,
  EXISTS (SELECT 1 FROM orders o WHERE o.agent_id = users.id AND o.status NOT IN ('delivered', 'cancelled')) AS is_busy,
  ${agentRating('users.id')} AS rating`;

adminRoutes.get('/agents', async (req, res) => {
  const { rows } = await query(
    `SELECT ${agentColumns} FROM users WHERE role = 'agent' ORDER BY (status = 'pending') DESC, created_at DESC`,
  );
  res.json(rows);
});

adminRoutes.patch('/agents/:id', async (req, res) => {
  const { status } = req.body ?? {};
  if (!['active', 'blocked'].includes(status)) throw new HttpError(400, 'Choose active or blocked.');
  if (!isId(req.params.id)) throw new HttpError(404, 'Delivery agent not found.');

  const agent = await transaction(async (db) => {
    // Orders are locked before agents everywhere, so transactions cannot wait on each other.
    await db.query('SELECT 1 FROM orders WHERE offered_to = $1 ORDER BY id FOR UPDATE', [req.params.id]);
    // Locked so an order cannot be offered to this agent while they are being blocked.
    await db.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [req.params.id]);
    const { rows } = await db.query(
      `UPDATE users SET status = $1, is_online = is_online AND $2
       WHERE id = $3 AND role = 'agent' RETURNING ${agentColumns}`,
      [status, status === 'active', req.params.id],
    );
    if (rows[0] && status === 'blocked') {
      if (rows[0].is_busy) throw new HttpError(409, `${rows[0].name} has a delivery in progress. Give it to someone else or wait until it is done.`);
      await db.query('DELETE FROM sessions WHERE user_id = $1', [rows[0].id]);
      // Their unanswered offers go back to all agents.
      await db.query('UPDATE orders SET offered_to = NULL WHERE offered_to = $1', [rows[0].id]);
    }
    return rows[0];
  });
  if (!agent) throw new HttpError(404, 'Delivery agent not found.');
  if (agent.status === 'blocked') disconnectUser(agent.id);
  else notifyAccount(agent.id);
  notifyChange();
  res.json(agent);
});
