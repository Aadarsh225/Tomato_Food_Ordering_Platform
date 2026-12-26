import { Router } from 'express';
import { query } from './db.js';
import { HttpError } from './errors.js';
import { isId, readText } from './input.js';
import { flag } from './menu.js';
import { tellAdmins } from './notify.js';

/** Complaints about dishes, which the restaurant can answer. Late or other problems are Tomato's to sort out. */
export const ABOUT_DISHES = ['missing', 'wrong', 'quality'];

// Mounted inside the kitchen routes, for the owner only. The customer's first name is all the kitchen sees of them.
export const kitchenComplaintRoutes = Router();

kitchenComplaintRoutes.get('/', async (req, res) => {
  const { rows } = await query(
    `SELECT s.id, s.order_id, s.problem, s.photos, s.is_open, s.created_at, split_part(c.name, ' ', 1) AS customer,
       s.kitchen_answer AS answer, s.kitchen_disputes AS disputes, s.kitchen_answered_at AS answered_at,
       (SELECT coalesce(json_agg(json_build_object('id', i.id, 'name', i.name, 'quantity', i.quantity) ORDER BY i.id), '[]')
        FROM order_items i WHERE i.order_id = o.id AND i.id = ANY(s.item_ids)) AS dishes,
       (SELECT m.text FROM support_messages m WHERE m.request_id = s.id AND NOT m.from_admin ORDER BY m.id LIMIT 1) AS details,
       (SELECT w.amount FROM wallet_entries w WHERE w.order_id = o.id AND w.kind = 'support') AS refunded
     FROM support_requests s JOIN orders o ON o.id = s.order_id JOIN users c ON c.id = o.customer_id
     WHERE o.restaurant_id = $1 AND s.problem = ANY($2) ORDER BY s.is_open DESC, s.id DESC LIMIT 100`,
    [req.restaurant.id, ABOUT_DISHES],
  );
  res.json(rows);
});

/** The restaurant's side, for support to read before refunding. It can be changed until the request is closed. */
kitchenComplaintRoutes.post('/:id/answer', async (req, res) => {
  const answer = readText(req.body?.answer, 'your answer', 3, 500);
  const disputes = flag(req.body?.disputes, 'whether you disagree');
  const { rows: [found] } = isId(req.params.id) ? await query(
    `SELECT s.id, s.is_open, o.id AS order_id FROM support_requests s JOIN orders o ON o.id = s.order_id
     WHERE s.id = $1 AND o.restaurant_id = $2 AND s.problem = ANY($3)`,
    [req.params.id, req.restaurant.id, ABOUT_DISHES],
  ) : { rows: [] };
  if (!found) throw new HttpError(404, 'Complaint not found.');
  if (!found.is_open) throw new HttpError(409, 'Tomato support has already closed this complaint.');
  await query('UPDATE support_requests SET kitchen_answer = $1, kitchen_disputes = $2, kitchen_answered_at = now() WHERE id = $3', [answer, disputes, found.id]);
  await tellAdmins({ title: `${req.restaurant.name} ${disputes ? 'disagrees with' : 'answered'} the complaint about order #${found.order_id}`, body: answer.slice(0, 120), url: '/admin/support' });
  res.status(204).end();
});
