import { Router } from 'express';
import { query } from './db.js';
import { text } from './input.js';

// Never kept in the log, whatever form they are sent in.
const SECRET = /password|secret|token/i;
const MAX_DETAILS = 2000;

/** What the admin sent, without secrets. Photos and very large bodies are left out. */
export function logDetails(body) {
  if (!body || typeof body !== 'object' || Buffer.isBuffer(body)) return null;
  const json = JSON.stringify(body, (key, value) => (SECRET.test(key) ? '(hidden)' : value));
  return json.length > MAX_DETAILS ? { note: 'Too large to keep' } : JSON.parse(json);
}

/** Records each admin change that worked. Mounted after the admin check, so req.user is an admin. */
export function logAdminChanges(req, res, next) {
  if (req.method === 'GET') return next();
  const path = req.originalUrl.replace(/^\/api\/admin/, '').split('?')[0];
  res.on('finish', () => {
    if (res.statusCode >= 400) return;
    // shortcut: written after the change is saved, so a database failure here loses the entry (it is logged to the console). Move it into each change's transaction if the log must be complete.
    query('INSERT INTO admin_log (admin_id, method, path, details) VALUES ($1, $2, $3, $4)', [req.user.id, req.method, path, logDetails(req.body)])
      .catch((error) => console.error('Admin log:', error.message, req.method, path));
  });
  next();
}

export const adminLogRoutes = Router();

/** The latest 200 changes, optionally only those whose page or admin name contains the search. */
adminLogRoutes.get('/', async (req, res) => {
  const search = text(req.query.q).slice(0, 60);
  const { rows } = await query(
    `SELECT l.id, l.method, l.path, l.details, l.created_at, u.name AS admin_name
     FROM admin_log l LEFT JOIN users u ON u.id = l.admin_id
     WHERE $1 = '' OR l.path ILIKE '%' || $1 || '%' OR u.name ILIKE '%' || $1 || '%'
     ORDER BY l.id DESC LIMIT 200`,
    [search.replace(/[\\%_]/g, '\\$&')],
  );
  res.json(rows);
});
