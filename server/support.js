import { Router } from 'express';
import { requireRole } from './auth.js';
import { query, transaction } from './db.js';
import { HttpError } from './errors.js';
import { isId, readInt, readText } from './input.js';
import { createLimiter } from './limiter.js';
import { notifyChange, notifyUser } from './live.js';
import { readPhotos, receiveCustomerPhoto } from './menu.js';
import { tellAdmins } from './notify.js';
import { ABOUT_DISHES } from './complaints.js';
import { ITEMS } from './order-actions.js';
import { addEntry } from './wallet.js';

const ASK_WITHIN_DAYS = 7;

// Refund abuse: a customer is flagged at this many refunds, or complaints about dishes, in RISK_DAYS. An admin's
// clearing starts the count again from then.
export const RISK_DAYS = 60;
export const RISK_LIMIT = 3;
/** A customer's refund history as JSON, for the customer whose ID is the given SQL expression. */
export const customerRisk = (id) => `(SELECT json_build_object('refunds', k.refunds, 'refunded', k.refunded, 'complaints', k.complaints, 'orders', k.orders,
    'cod_refusals', rk.cod_refusals, 'cleared_at', rk.risk_cleared_at, 'flagged', k.refunds >= ${RISK_LIMIT} OR k.complaints >= ${RISK_LIMIT})
  FROM users rk CROSS JOIN LATERAL (
    SELECT (SELECT count(*) FROM wallet_entries w WHERE w.user_id = rk.id AND w.kind = 'support' AND w.created_at > p.since)::int AS refunds,
      (SELECT coalesce(sum(w.amount), 0) FROM wallet_entries w WHERE w.user_id = rk.id AND w.kind = 'support' AND w.created_at > p.since)::int AS refunded,
      (SELECT count(*) FROM support_requests q JOIN orders ro ON ro.id = q.order_id
        WHERE ro.customer_id = rk.id AND q.problem IN ('missing', 'wrong', 'quality') AND q.created_at > p.since)::int AS complaints,
      (SELECT count(*) FROM orders ro WHERE ro.customer_id = rk.id AND ro.status = 'delivered' AND ro.delivered_at > p.since)::int AS orders
    -- greatest() skips a NULL, so a customer never cleared counts the whole period.
    FROM (SELECT greatest(now() - interval '${RISK_DAYS} days', rk.risk_cleared_at) AS since) p
  ) k WHERE rk.id = ${id})`;
const sent = createLimiter(30, 60_000);

const problemsFor = (order) => {
  if (!order.in_time) return [];
  if (order.status === 'delivered') return [...ABOUT_DISHES, 'late', 'other'];
  return order.status === 'cancelled' ? ['other'] : ['late', 'other'];
};

const MESSAGES = (mine) => `(SELECT coalesce(json_agg(json_build_object('id', m.id, 'text', m.text, 'created_at', m.created_at, 'mine', m.from_admin = ${mine === 'admin'}) ORDER BY m.id), '[]')
  FROM support_messages m WHERE m.request_id = s.id) AS messages`;

const say = (db, requestId, fromAdmin, message) =>
  db.query('INSERT INTO support_messages (request_id, from_admin, text) VALUES ($1, $2, $3)', [requestId, fromAdmin, message]);

/** Adds a message while the request is open. Returns who and which order it is about. */
async function reply(requestId, fromAdmin, message) {
  const { rows: [found] } = await query(
    `WITH added AS (
       INSERT INTO support_messages (request_id, from_admin, text)
       SELECT id, $2, $3 FROM support_requests WHERE id = $1 AND is_open RETURNING request_id
     ) SELECT o.id, o.customer_id FROM added JOIN support_requests s ON s.id = added.request_id JOIN orders o ON o.id = s.order_id`,
    [requestId, fromAdmin, message],
  );
  if (!found) throw new HttpError(409, 'This request is closed.');
  return found;
}

export const supportRoutes = Router();
supportRoutes.use(requireRole('customer'));

/** SQL on `s`: the request is closed, not rated yet, and was closed in the last 7 days. */
const CAN_RATE = "(NOT s.is_open AND s.help_rating IS NULL AND s.closed_at > now() - interval '7 days')";

supportRoutes.param('orderId', async (req, res, next, id) => {
  const { rows: [order] } = isId(id) ? await query(
    `SELECT o.id, o.status, r.name AS restaurant_name, r.owner_id, coalesce(o.delivered_at, o.created_at) > now() - make_interval(days => $3) AS in_time, ${ITEMS}
     FROM orders o JOIN restaurants r ON r.id = o.restaurant_id WHERE o.id = $1 AND o.customer_id = $2 AND o.status <> 'awaiting_payment'`,
    [id, req.user.id, ASK_WITHIN_DAYS],
  ) : { rows: [] };
  if (!order) throw new HttpError(404, 'Order not found.');
  req.order = order;
  next();
});

supportRoutes.get('/:orderId', async (req, res) => {
  const { rows: [request = null] } = await query(
    `SELECT s.id, s.problem, s.is_open, s.photos, s.created_at, s.help_rating, ${CAN_RATE} AS can_rate, ${MESSAGES('customer')} FROM support_requests s WHERE s.order_id = $1 ORDER BY s.id DESC LIMIT 1`,
    [req.order.id],
  );
  const { id, restaurant_name, items } = req.order;
  res.json({ id, restaurant_name, items, request, problems: problemsFor(req.order) });
});

supportRoutes.post('/:orderId', async (req, res) => {
  const { problem, itemIds = [] } = req.body ?? {};
  const { order } = req;
  if (!order.in_time) throw new HttpError(409, `You can ask for help for ${ASK_WITHIN_DAYS} days after an order.`);
  if (!problemsFor(order).includes(problem)) throw new HttpError(400, 'Choose what went wrong.');
  const needsDishes = ABOUT_DISHES.includes(problem);
  const known = new Set(order.items.map((item) => item.id));
  if (!Array.isArray(itemIds) || !itemIds.every((id) => known.has(id)) || (needsDishes && !itemIds.length)) throw new HttpError(400, 'Choose the dishes this is about.');
  const details = readText(req.body.details, 'what happened', needsDishes ? 0 : 3, 500);
  const photos = readPhotos(req.body.photos);

  await transaction(async (db) => {
    const { rows: [request] } = await db.query(
      'INSERT INTO support_requests (order_id, problem, item_ids, photos) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING id',
      [order.id, problem, needsDishes ? [...new Set(itemIds)] : [], photos],
    );
    if (!request) throw new HttpError(409, 'You already have an open request for this order.');
    if (details) await say(db, request.id, false, details);
  });
  await tellAdmins({ title: `Help needed with order #${order.id}`, body: order.restaurant_name, url: '/admin/support' });
  // The restaurant may answer a complaint about its dishes before support decides.
  if (needsDishes && order.owner_id) notifyUser(order.owner_id, { title: `A customer reported a problem with order #${order.id}`, body: 'You can answer it for Tomato support.', url: '/kitchen/complaints' });
  notifyChange(req.user.id);
  res.status(204).end();
});

/** Rates the help on the order's latest request, once, within a week of support closing it. */
supportRoutes.post('/:orderId/rating', async (req, res) => {
  const { rating } = req.body ?? {};
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new HttpError(400, 'Choose 1 to 5 stars.');
  const comment = readText(req.body.comment, 'a comment', 0, 300) || null;
  const { rowCount } = await query(
    `UPDATE support_requests s SET help_rating = $2, help_comment = $3, rated_at = now()
     WHERE s.id = (SELECT id FROM support_requests WHERE order_id = $1 ORDER BY id DESC LIMIT 1) AND ${CAN_RATE}`,
    [req.order.id, rating, comment],
  );
  if (!rowCount) throw new HttpError(409, 'You can rate the help once, within 7 days after the request is closed.');
  res.status(204).end();
});

supportRoutes.post('/:orderId/photos', (req, res, next) => {
  if (!problemsFor(req.order).length) throw new HttpError(409, 'It is too late to ask for help with this order.');
  next();
}, receiveCustomerPhoto);

supportRoutes.post('/:orderId/messages', async (req, res) => {
  const message = readText(req.body?.text, 'a message', 1, 500);
  if (sent.isReached(req.user.id)) throw new HttpError(429, 'You are sending messages too quickly. Wait a minute and try again.');
  sent.add(req.user.id);
  const { rows: [request] } = await query('SELECT id FROM support_requests WHERE order_id = $1 AND is_open', [req.order.id]);
  await reply(request?.id ?? null, false, message);
  await tellAdmins({ title: `Message about order #${req.order.id}`, body: message.slice(0, 120), url: '/admin/support' });
  notifyChange(req.user.id);
  res.status(204).end();
});

// Mounted inside the admin routes, which already require the admin role.
export const adminSupportRoutes = Router();
adminSupportRoutes.param('id', (req, res, next, id) => next(isId(id) ? undefined : new HttpError(404, 'Request not found.')));

const REFUNDABLE = "CASE WHEN o.status = 'delivered' THEN o.total + o.wallet_used - o.tip - o.agent_bonus ELSE 0 END";

/** How customers rated the help in the last 30 days, by who closed the request, and the low ratings to learn from. Admins only. */
adminSupportRoutes.get('/ratings', async (req, res) => {
  if (req.user.role !== 'admin') throw new HttpError(403, 'Only an admin can see help ratings.');
  const RECENT = "s.rated_at > now() - interval '30 days'";
  const [people, low] = await Promise.all([
    query(`SELECT coalesce(u.name, 'Someone no longer on the team') AS name, count(*)::int AS rated, round(avg(s.help_rating), 1)::float AS average
           FROM support_requests s LEFT JOIN users u ON u.id = s.closed_by WHERE ${RECENT} GROUP BY u.id, u.name ORDER BY rated DESC, name`),
    query(`SELECT s.order_id, s.help_rating AS rating, s.help_comment AS comment, s.rated_at, u.name AS closed_by
           FROM support_requests s LEFT JOIN users u ON u.id = s.closed_by WHERE ${RECENT} AND s.help_rating <= 2 ORDER BY s.rated_at DESC LIMIT 20`),
  ]);
  res.json({ people: people.rows, low: low.rows });
});

adminSupportRoutes.get('/', async (req, res) => {
  const { status = 'open' } = req.query;
  if (!['open', 'closed'].includes(status)) throw new HttpError(400, 'Choose open or closed.');
  // Open ones are oldest first, so nobody is kept waiting.
  const { rows } = await query(
    `SELECT s.id, s.order_id, s.problem, s.item_ids, s.photos, s.is_open, s.created_at, o.door_photo, s.kitchen_answer, s.kitchen_disputes, s.kitchen_answered_at, c.name AS customer_name, c.phone AS customer_phone,
       r.name AS restaurant_name, r.owner_id IS NOT NULL AS has_kitchen_login, a.name AS agent_name, o.status AS order_status, ${REFUNDABLE} AS refundable,
       (SELECT w.amount FROM wallet_entries w WHERE w.order_id = o.id AND w.kind = 'support') AS refunded, ${customerRisk('o.customer_id')} AS customer_risk, ${ITEMS}, ${MESSAGES('admin')}
     FROM support_requests s JOIN orders o ON o.id = s.order_id JOIN users c ON c.id = o.customer_id
       JOIN restaurants r ON r.id = o.restaurant_id LEFT JOIN users a ON a.id = o.agent_id
     WHERE s.is_open = $1 ORDER BY s.id ${status === 'open' ? 'ASC' : 'DESC'} LIMIT 100`,
    [status === 'open'],
  );
  res.json(rows);
});

function tellCustomer({ customer_id: customerId, id }, title, body) {
  notifyUser(customerId, { title, body, url: `/orders/${id}/help` });
  notifyChange(customerId);
}

adminSupportRoutes.post('/:id/messages', async (req, res) => {
  const message = readText(req.body?.text, 'a message', 1, 500);
  tellCustomer(await reply(req.params.id, true, message), 'Tomato support replied', message.slice(0, 120));
  res.status(204).end();
});

/** Puts money in the customer's wallet. Once per order, however many requests it has. */
adminSupportRoutes.post('/:id/refund', async (req, res) => {
  const amount = readInt(req.body?.amount, 'The refund', 1, 1_000_000);
  const order = await transaction(async (db) => {
    const { rows: [found] } = await db.query(
      `SELECT o.id, o.customer_id, s.is_open, ${REFUNDABLE} AS refundable FROM support_requests s JOIN orders o ON o.id = s.order_id WHERE s.id = $1 FOR UPDATE OF s`,
      [req.params.id],
    );
    if (!found) throw new HttpError(404, 'Request not found.');
    if (!found.is_open) throw new HttpError(409, 'This request is closed.');
    if (!found.refundable) throw new HttpError(409, 'Only a delivered order can be refunded here. Cancelling an order refunds it.');
    if (amount > found.refundable) throw new HttpError(400, `This order cost ₹${found.refundable} without the tip, so refund that or less.`);
    if (!await addEntry(db, found.customer_id, amount, 'support', found.id)) throw new HttpError(409, 'This order has already been refunded.');
    await say(db, req.params.id, true, `We have added ₹${amount} to your Tomato wallet.`);
    return found;
  });
  tellCustomer(order, `₹${amount} was added to your wallet`, `For order #${order.id}`);
  res.status(204).end();
});

adminSupportRoutes.post('/:id/close', async (req, res) => {
  const { rows: [order] } = await query(
    'UPDATE support_requests s SET is_open = FALSE, closed_by = $2, closed_at = now() FROM orders o WHERE s.id = $1 AND s.is_open AND o.id = s.order_id RETURNING o.id, o.customer_id',
    [req.params.id, req.user.id],
  );
  if (!order) throw new HttpError(409, 'This request is already closed.');
  tellCustomer(order, 'Your help request was closed', `Order #${order.id}. Tell us how we did.`);
  res.status(204).end();
});
