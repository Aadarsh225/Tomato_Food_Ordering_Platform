import { Router } from 'express';
import { query } from './db.js';
import { HttpError } from './errors.js';

export const inboxRoutes = Router();

inboxRoutes.use((req, res, next) => next(req.user ? undefined : new HttpError(401, 'Please log in to continue.')));

inboxRoutes.get('/', async (req, res) => {
  const { rows } = await query('SELECT id, title, body, url, read_at IS NOT NULL AS is_read, created_at FROM notifications WHERE user_id = $1 ORDER BY id DESC LIMIT 50', [req.user.id]);
  res.json({ unread: rows.filter((n) => !n.is_read).length, items: rows });
});

inboxRoutes.post('/read', async (req, res) => {
  await query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [req.user.id]);
  res.status(204).end();
});
