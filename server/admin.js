import { Router } from 'express';
import { requireRole } from './auth.js';
import { query, transaction } from './db.js';
import { HttpError } from './errors.js';
import { isId } from './input.js';

export const adminRoutes = Router();
adminRoutes.use(requireRole('admin'));

const agentColumns = 'id, name, email, phone, vehicle, status, created_at';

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
    const { rows } = await db.query(
      `UPDATE users SET status = $1, is_online = is_online AND $2
       WHERE id = $3 AND role = 'agent' RETURNING ${agentColumns}`,
      [status, status === 'active', req.params.id],
    );
    if (rows[0] && status === 'blocked') await db.query('DELETE FROM sessions WHERE user_id = $1', [rows[0].id]);
    return rows[0];
  });
  if (!agent) throw new HttpError(404, 'Delivery agent not found.');
  res.json(agent);
});
