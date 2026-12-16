import { Router } from 'express';
import { requireRole } from './auth.js';
import { query } from './db.js';
import { HttpError } from './errors.js';
import { isId, text } from './input.js';

const MAX_ADDRESSES = 10;

export const addressRoutes = Router();
addressRoutes.use(requireRole('customer'));

addressRoutes.get('/', async (req, res) => {
  const { rows } = await query('SELECT id, label, line, area FROM addresses WHERE user_id = $1 ORDER BY id', [req.user.id]);
  res.json(rows);
});

addressRoutes.post('/', async (req, res) => {
  const label = text(req.body?.label);
  const line = text(req.body?.line);
  const area = text(req.body?.area);
  if (!['Home', 'Work', 'Other'].includes(label)) throw new HttpError(400, 'Choose Home, Work or Other.');
  if (line.length < 5 || line.length > 200) throw new HttpError(400, 'Enter your house number, building and street.');
  if (area.length < 2 || area.length > 80) throw new HttpError(400, 'Enter your area.');

  const { rows } = await query(
    `INSERT INTO addresses (user_id, label, line, area)
     SELECT $1, $2, $3, $4 WHERE (SELECT count(*) FROM addresses WHERE user_id = $1) < $5
     RETURNING id, label, line, area`,
    [req.user.id, label, line, area, MAX_ADDRESSES],
  );
  if (!rows[0]) throw new HttpError(409, `You can save up to ${MAX_ADDRESSES} addresses. Remove one first.`);
  res.status(201).json(rows[0]);
});

addressRoutes.delete('/:id', async (req, res) => {
  const { rowCount } = isId(req.params.id)
    ? await query('DELETE FROM addresses WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id])
    : { rowCount: 0 };
  if (!rowCount) throw new HttpError(404, 'Address not found.');
  res.status(204).end();
});
