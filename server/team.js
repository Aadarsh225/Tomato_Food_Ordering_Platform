import { Router } from 'express';
import { hashPassword, readAccount } from './auth.js';
import { query } from './db.js';
import { HttpError } from './errors.js';
import { isId } from './input.js';
import { notifyAccount } from './live.js';

/** The admin pages support staff may use: orders, help requests, customers and agents' emergency alerts, and the agent list the orders page needs. */
export const supportMayUse = (req) => /^\/(orders|support|customers|alerts)(\/|$)/.test(req.path) || (req.method === 'GET' && req.path === '/agents');

// Mounted inside the admin routes, so only admins reach it.
export const teamRoutes = Router();

teamRoutes.get('/', async (req, res) => {
  const { rows } = await query("SELECT id, name, email, phone, status, created_at FROM users WHERE role = 'support' ORDER BY name");
  res.json(rows);
});

/** An admin makes a support account and gives the person its first password, which they should change. */
teamRoutes.post('/', async (req, res) => {
  const user = readAccount(req.body);
  const { rows: [created] } = await query(
    `INSERT INTO users (name, email, phone, password_hash, role, status) VALUES ($1, $2, $3, $4, 'support', 'active')
     ON CONFLICT DO NOTHING RETURNING id`,
    [user.name, user.email, user.phone, await hashPassword(user.password)],
  );
  if (!created) throw new HttpError(409, 'An account with this email already exists.');
  res.status(201).json(created);
});

/** Blocks a support account, logging it out everywhere, or lets it back in. */
teamRoutes.patch('/:id', async (req, res) => {
  const status = req.body?.status;
  if (!['active', 'blocked'].includes(status)) throw new HttpError(400, 'Choose active or blocked.');
  const { rowCount } = isId(req.params.id) ? await query("UPDATE users SET status = $1 WHERE id = $2 AND role = 'support'", [status, req.params.id]) : { rowCount: 0 };
  if (!rowCount) throw new HttpError(404, 'Team member not found.');
  if (status === 'blocked') await query('DELETE FROM sessions WHERE user_id = $1', [req.params.id]);
  notifyAccount(Number(req.params.id));
  res.status(204).end();
});
