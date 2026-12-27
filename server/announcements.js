import { Router } from 'express';
import { query } from './db.js';
import { HttpError } from './errors.js';
import { text } from './input.js';
import { notifyUser } from './live.js';

/** Who an announcement can go to: the role it reaches and the page the notification opens. */
const AUDIENCES = { agents: { role: 'agent', url: '/agent' }, restaurants: { role: 'restaurant', url: '/kitchen' } };

// Mounted inside the admin routes, so only admins reach it.
export const adminAnnouncementRoutes = Router();

adminAnnouncementRoutes.get('/', async (req, res) => {
  const { rows } = await query(
    `SELECT a.id, a.audience, a.title, a.body, a.recipients, a.created_at, u.name AS sent_by
     FROM announcements a LEFT JOIN users u ON u.id = a.sent_by ORDER BY a.id DESC LIMIT 30`,
  );
  res.json(rows);
});

adminAnnouncementRoutes.post('/', async (req, res) => {
  const audience = AUDIENCES[req.body?.audience];
  const title = text(req.body?.title), body = text(req.body?.body);
  if (!audience) throw new HttpError(400, 'Choose agents or restaurants.');
  if (!title || title.length > 80) throw new HttpError(400, 'Write a title of up to 80 characters.');
  if (body.length > 500) throw new HttpError(400, 'Keep the message to 500 characters.');
  const { rows: people } = await query("SELECT id FROM users WHERE role = $1 AND status = 'active'", [audience.role]);
  const { rows: [saved] } = await query(
    'INSERT INTO announcements (audience, title, body, recipients, sent_by) VALUES ($1, $2, $3, $4, $5) RETURNING id, recipients',
    [req.body.audience, title, body, people.length, req.user.id],
  );
  for (const { id } of people) notifyUser(id, { title, body, url: audience.url });
  res.status(201).json(saved);
});
