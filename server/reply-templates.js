import { Router } from 'express';
import { query } from './db.js';
import { HttpError } from './errors.js';
import { isId, readText } from './input.js';

export const MAX_REPLY_TEMPLATES = 10;

// Mounted inside the kitchen routes on /reply-templates, for the owner only, like the reviews they answer.
export const replyTemplateRoutes = Router();

replyTemplateRoutes.get('/', async (req, res) => {
  const { rows } = await query('SELECT id, text FROM reply_templates WHERE restaurant_id = $1 ORDER BY id', [req.restaurant.id]);
  res.json(rows);
});

replyTemplateRoutes.post('/', async (req, res) => {
  const text = readText(req.body?.text, 'the reply', 3, 500);
  // Counted in the insert, so two saves at once cannot pass the limit together.
  const { rows: [saved] } = await query(
    `INSERT INTO reply_templates (restaurant_id, text) SELECT $1, $2
     WHERE (SELECT count(*) FROM reply_templates WHERE restaurant_id = $1) < $3 RETURNING id, text`,
    [req.restaurant.id, text, MAX_REPLY_TEMPLATES],
  );
  if (!saved) throw new HttpError(409, `You can keep up to ${MAX_REPLY_TEMPLATES} saved replies. Delete one first.`);
  res.status(201).json(saved);
});

replyTemplateRoutes.delete('/:id', async (req, res) => {
  const { rowCount } = isId(req.params.id) ? await query('DELETE FROM reply_templates WHERE id = $1 AND restaurant_id = $2', [req.params.id, req.restaurant.id]) : { rowCount: 0 };
  if (!rowCount) throw new HttpError(404, 'Saved reply not found.');
  res.status(204).end();
});
