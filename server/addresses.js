import { Router } from 'express';
import { requireRole } from './auth.js';
import { query } from './db.js';
import { HttpError } from './errors.js';
import { readPin } from './geo.js';
import { isId, text } from './input.js';

const MAX_ADDRESSES = 10;

function readDirections(body) {
  const directions = text(body?.directions);
  if (directions.length > 150) throw new HttpError(400, 'Keep the directions under 150 characters.');
  return directions;
}

export const addressRoutes = Router();
addressRoutes.use(requireRole('customer'));

addressRoutes.get('/', async (req, res) => {
  const { rows } = await query('SELECT id, label, line, area, directions, lat, lng, pin_reported_at FROM addresses WHERE user_id = $1 ORDER BY id', [req.user.id]);
  res.json(rows);
});

addressRoutes.post('/', async (req, res) => {
  const label = text(req.body?.label);
  const line = text(req.body?.line);
  const area = text(req.body?.area);
  if (!['Home', 'Work', 'Other'].includes(label)) throw new HttpError(400, 'Choose Home, Work or Other.');
  if (line.length < 5 || line.length > 200) throw new HttpError(400, 'Enter your house number, building and street.');
  if (area.length < 2 || area.length > 80) throw new HttpError(400, 'Enter your area.');
  const pin = readPin(req.body);
  const directions = readDirections(req.body);

  const { rows } = await query(
    `INSERT INTO addresses (user_id, label, line, area, lat, lng, directions)
     SELECT $1, $2, $3, $4, $5, $6, $8 WHERE (SELECT count(*) FROM addresses WHERE user_id = $1) < $7
     RETURNING id, label, line, area, directions, lat, lng`,
    [req.user.id, label, line, area, ...pin, MAX_ADDRESSES, directions],
  );
  if (!rows[0]) throw new HttpError(409, `You can save up to ${MAX_ADDRESSES} addresses. Remove one first.`);
  res.status(201).json(rows[0]);
});

addressRoutes.put('/:id/pin', async (req, res) => {
  const pin = readPin(req.body);
  const { rowCount } = isId(req.params.id)
    ? await query('UPDATE addresses SET lat = $1, lng = $2, pin_reported_at = NULL WHERE id = $3 AND user_id = $4', [...pin, req.params.id, req.user.id])
    : { rowCount: 0 };
  if (!rowCount) throw new HttpError(404, 'Address not found.');
  res.status(204).end();
});

addressRoutes.put('/:id/directions', async (req, res) => {
  const directions = readDirections(req.body);
  const { rowCount } = isId(req.params.id)
    ? await query('UPDATE addresses SET directions = $1 WHERE id = $2 AND user_id = $3', [directions, req.params.id, req.user.id])
    : { rowCount: 0 };
  if (!rowCount) throw new HttpError(404, 'Address not found.');
  res.status(204).end();
});

addressRoutes.delete('/:id', async (req, res) => {
  const { rowCount } = isId(req.params.id)
    ? await query('DELETE FROM addresses WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id])
    : { rowCount: 0 };
  if (!rowCount) throw new HttpError(404, 'Address not found.');
  res.status(204).end();
});
