import { Router } from 'express';
import { query } from './db.js';
import { HttpError } from './errors.js';
import { isId, text } from './input.js';

const MAX_NOTES = 50;

/** Notes about one customer, by admins and support staff. Mounted in the admin routes at /customers/:id/notes. */
export const customerNoteRoutes = Router({ mergeParams: true });

async function customerId(req) {
  const { rows: [customer] } = isId(req.params.id) ? await query("SELECT id FROM users WHERE id = $1 AND role = 'customer'", [req.params.id]) : { rows: [] };
  if (!customer) throw new HttpError(404, 'Customer not found.');
  return customer.id;
}

customerNoteRoutes.get('/', async (req, res) => {
  const { rows } = await query(
    `SELECT n.id, n.text, n.created_at, n.author_id, coalesce(a.name, 'A former team member') AS author
       FROM customer_notes n LEFT JOIN users a ON a.id = n.author_id WHERE n.customer_id = $1 ORDER BY n.id DESC`,
    [await customerId(req)],
  );
  res.json(rows);
});

customerNoteRoutes.post('/', async (req, res) => {
  const note = text(req.body?.text);
  if (note.length < 3 || note.length > 300) throw new HttpError(400, 'Write a note of 3 to 300 characters.');
  const id = await customerId(req);
  const { rowCount } = await query(
    'INSERT INTO customer_notes (customer_id, author_id, text) SELECT $1, $2, $3 WHERE (SELECT count(*) FROM customer_notes WHERE customer_id = $1) < $4',
    [id, req.user.id, note, MAX_NOTES],
  );
  if (!rowCount) throw new HttpError(409, `A customer can have up to ${MAX_NOTES} notes. Delete an old one first.`);
  res.status(201).end();
});

/** The person who wrote a note, or an admin, can delete it. */
customerNoteRoutes.delete('/:noteId', async (req, res) => {
  const { rowCount } = isId(req.params.noteId)
    ? await query('DELETE FROM customer_notes WHERE id = $1 AND customer_id = $2 AND (author_id = $3 OR $4)', [req.params.noteId, await customerId(req), req.user.id, req.user.role === 'admin'])
    : { rowCount: 0 };
  if (!rowCount) throw new HttpError(404, 'Note not found, or it is not yours to delete.');
  res.status(204).end();
});
