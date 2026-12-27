import { Router } from 'express';
import { query } from './db.js';
import { HttpError } from './errors.js';
import { isId, readText } from './input.js';
import { notifyChange, notifyUser } from './live.js';
import { tellAdmins } from './notify.js';

/** An owner asks Tomato to hide one review of their restaurant, once, with a reason. */
export async function reportReview(restaurant, orderId, body) {
  const reason = readText(body?.reason, 'a reason', 10, 300);
  if (!isId(orderId)) throw new HttpError(404, 'Review not found.');
  const { rows: [report] } = await query(
    `INSERT INTO review_reports (order_id, restaurant_id, reason)
     SELECT v.order_id, v.restaurant_id, $3 FROM reviews v WHERE v.order_id = $1 AND v.restaurant_id = $2 AND NOT v.is_hidden
     ON CONFLICT (order_id) DO NOTHING RETURNING order_id`,
    [orderId, restaurant.id, reason],
  );
  if (!report) {
    const { rowCount } = await query('SELECT 1 FROM review_reports WHERE order_id = $1 AND restaurant_id = $2', [orderId, restaurant.id]);
    throw rowCount ? new HttpError(409, 'You have already reported this review.') : new HttpError(404, 'Review not found.');
  }
  await tellAdmins({ title: `${restaurant.name} reported a review`, body: reason.slice(0, 120), url: '/admin/restaurants' });
  notifyChange();
}

/** The report on each review of a restaurant: open, hidden or kept. */
export async function reportsOf(restaurantId) {
  const { rows } = await query('SELECT order_id, status FROM review_reports WHERE restaurant_id = $1', [restaurantId]);
  return new Map(rows.map((r) => [r.order_id, r.status]));
}

// Mounted inside the admin routes, so only admins reach it.
export const adminReviewReportRoutes = Router();

adminReviewReportRoutes.get('/', async (req, res) => {
  const { rows } = await query(
    `SELECT p.order_id AS id, p.reason, p.status, p.created_at, p.decided_at, r.id AS restaurant_id, r.name AS restaurant,
       v.rating, v.comment, v.photos, split_part(u.name, ' ', 1) AS customer
     FROM review_reports p JOIN reviews v ON v.order_id = p.order_id JOIN restaurants r ON r.id = p.restaurant_id
       JOIN orders o ON o.id = p.order_id JOIN users u ON u.id = o.customer_id
     WHERE p.status = 'open' OR p.decided_at > now() - interval '30 days'
     ORDER BY p.status <> 'open', p.created_at DESC`,
  );
  res.json(rows);
});

/** Hides the review or keeps it, then tells the owner. */
adminReviewReportRoutes.post('/:id', async (req, res) => {
  const status = { hide: 'hidden', keep: 'kept' }[req.body?.decision];
  if (!status) throw new HttpError(400, 'Choose to hide the review or keep it.');
  const { rows: [report] } = isId(req.params.id) ? await query(
    `UPDATE review_reports p SET status = $1, decided_by = $2, decided_at = now() FROM restaurants r
     WHERE p.order_id = $3 AND p.status = 'open' AND r.id = p.restaurant_id RETURNING r.owner_id, r.name`,
    [status, req.user.id, req.params.id],
  ) : { rows: [] };
  if (!report) throw new HttpError(404, 'No open report on this review.');
  if (status === 'hidden') await query('UPDATE reviews SET is_hidden = TRUE WHERE order_id = $1', [req.params.id]);
  if (report.owner_id) {
    notifyUser(report.owner_id, status === 'hidden'
      ? { title: 'The review you reported is hidden', body: `Customers no longer see the review on order #${req.params.id}.`, url: '/kitchen/reviews' }
      : { title: 'The review you reported stays', body: `Tomato checked the review on order #${req.params.id} and kept it. You can still reply to it.`, url: '/kitchen/reviews' });
  }
  notifyChange();
  res.status(204).end();
});
