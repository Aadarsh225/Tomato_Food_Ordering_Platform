import { Router } from 'express';
import { query } from './db.js';
import { HttpError } from './errors.js';
import { isId, readText } from './input.js';
import { createLimiter } from './limiter.js';
import { notifyOwnPages, notifyUser } from './live.js';

export const chatRoutes = Router();
const sent = createLimiter(30, 60_000);

/** SQL for how many messages on order `o` one side has not read. */
export const unreadBy = (reader) => `(SELECT count(*)::int FROM messages m WHERE m.order_id = o.id AND m.agent_id = o.agent_id
  AND m.read_at IS NULL AND m.from_agent = ${reader === 'customer'}) AS unread`;

/** The delivery under way that this user is part of, as its customer or its agent. */
chatRoutes.param('orderId', async (req, res, next, id) => {
  if (!req.user) throw new HttpError(401, 'Please log in to continue.');
  const { rows: [order] } = isId(id)
    ? await query(
      `SELECT o.id, o.customer_id, o.agent_id, c.name AS customer_name, a.name AS agent_name
       FROM orders o JOIN users c ON c.id = o.customer_id JOIN users a ON a.id = o.agent_id
       WHERE o.id = $1 AND $2 IN (o.customer_id, o.agent_id) AND o.status NOT IN ('delivered', 'cancelled')`,
      [id, req.user.id],
    )
    : { rows: [] };
  if (!order) throw new HttpError(404, 'This chat is closed.');
  req.order = order;
  req.isAgent = order.agent_id === req.user.id;
  next();
});

/** Reading the chat marks the other person's messages as read. */
chatRoutes.get('/:orderId', async (req, res) => {
  const values = [req.order.id, req.order.agent_id, req.isAgent];
  const { rowCount: newlyRead } = await query('UPDATE messages SET read_at = now() WHERE order_id = $1 AND agent_id = $2 AND from_agent <> $3 AND read_at IS NULL', values);
  // The unread count is part of another request.
  if (newlyRead) notifyOwnPages(req.user.id);
  const { rows } = await query(
    'SELECT id, text, created_at, from_agent = $3 AS mine FROM messages WHERE order_id = $1 AND agent_id = $2 ORDER BY id DESC LIMIT 200', values,
  );
  res.json(rows.reverse());
});

chatRoutes.post('/:orderId', async (req, res) => {
  const message = readText(req.body?.text, 'a message', 1, 500);
  if (sent.isReached(req.user.id)) throw new HttpError(429, 'You are sending messages too quickly. Wait a minute and try again.');
  sent.add(req.user.id);
  const { order, isAgent } = req;
  await query('INSERT INTO messages (order_id, agent_id, from_agent, text) VALUES ($1, $2, $3, $4)', [order.id, order.agent_id, isAgent, message]);
  const [to, from, url] = isAgent ? [order.customer_id, order.agent_name, `/orders/${order.id}`] : [order.agent_id, order.customer_name, '/agent'];
  notifyUser(to, { title: from.split(' ')[0], body: message, url, chat: order.id });
  res.status(204).end();
});
