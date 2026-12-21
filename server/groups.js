import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { requireRole } from './auth.js';
import { query, transaction } from './db.js';
import { HttpError } from './errors.js';
import { notifyOwnPages, notifyUser } from './live.js';
import { availableDishes, priceItem, readItems } from './pricing.js';

export const groupRoutes = Router();
groupRoutes.use(requireRole('customer'));
const MAX_PEOPLE = 15;
// A group is for one meal, so an old link stops working.
const OPEN = "created_at > now() - interval '1 day'";

async function findGroup(db, token, lock = false) {
  const { rows: [group] } = await db.query(`SELECT * FROM group_orders WHERE token = $1 AND ${OPEN}${lock ? ' FOR UPDATE' : ''}`, [String(token)]);
  if (!group) throw new HttpError(404, 'This group order has ended or the link is wrong. Ask for a new link.');
  return group;
}

const peopleIn = async (groupId) => (await query('SELECT user_id FROM group_order_members WHERE group_id = $1', [groupId])).rows.map((m) => m.user_id);
const tellEveryone = async (group) => (await peopleIn(group.id)).forEach(notifyOwnPages);

groupRoutes.post('/', async (req, res) => {
  const { rows: [restaurant] } = await query('SELECT id FROM restaurants WHERE id = $1 AND is_open', [Number(req.body?.restaurantId) || 0]);
  if (!restaurant) throw new HttpError(404, 'This restaurant is not taking orders.');
  const token = randomBytes(12).toString('base64url');
  const { rows: [group] } = await query('INSERT INTO group_orders (token, host_id, restaurant_id) VALUES ($1, $2, $3) RETURNING id', [token, req.user.id, restaurant.id]);
  await query('INSERT INTO group_order_members (group_id, user_id) VALUES ($1, $2)', [group.id, req.user.id]);
  res.status(201).json({ token });
});

/** Everyone's dishes at today's menu prices, worked out here so nobody can change what others see. */
groupRoutes.get('/:token', async (req, res) => {
  const group = await findGroup({ query }, req.params.token);
  const { rows: [restaurant] } = await query('SELECT id, name FROM restaurants WHERE id = $1', [group.restaurant_id]);
  const { rows: members } = await query(
    `SELECT u.id, u.name, m.items FROM group_order_members m JOIN users u ON u.id = m.user_id
     WHERE m.group_id = $1 ORDER BY u.id = $2 DESC, m.updated_at`,
    [group.id, group.host_id],
  );
  const dishes = await availableDishes({ query }, group.restaurant_id, members.flatMap((m) => m.items.map((i) => i.id)));
  const people = members.map((m) => {
    const lines = m.items.map((item) => {
      const line = priceItem(dishes.get(item.id), item);
      return line ? { ...line, quantity: item.quantity } : { id: item.id, quantity: item.quantity, size: item.size, addons: item.addons, unavailable: true };
    });
    return { id: m.id, name: m.name, isMe: m.id === req.user.id, lines, subtotal: lines.reduce((sum, l) => sum + (l.price ?? 0) * l.quantity, 0) };
  });
  const { rows: [order] } = group.order_id ? await query('SELECT id, status FROM orders WHERE id = $1', [group.order_id]) : { rows: [] };
  res.json({
    restaurant, host: people.find((p) => p.id === group.host_id)?.name, isHost: group.host_id === req.user.id,
    locked: group.locked, ordered: Boolean(order), orderId: group.host_id === req.user.id ? order?.id : undefined, people,
  });
});

/** Puts in, replaces or (with none) takes out the dishes of the person asking. */
groupRoutes.put('/:token/items', async (req, res) => {
  const items = Array.isArray(req.body?.items) && !req.body.items.length ? [] : readItems(req.body?.items);
  const group = await transaction(async (db) => {
    const found = await findGroup(db, req.params.token, true);
    if (found.order_id) throw new HttpError(409, 'This group order has already been placed.');
    if (found.locked) throw new HttpError(409, 'The host has closed this group order and is checking out. Ask them to open it again.');
    const { rows: [{ count }] } = await db.query('SELECT count(*)::int FROM group_order_members WHERE group_id = $1 AND user_id <> $2', [found.id, req.user.id]);
    if (count >= MAX_PEOPLE) throw new HttpError(409, `A group order can have up to ${MAX_PEOPLE} people.`);
    await db.query(
      `INSERT INTO group_order_members (group_id, user_id, items) VALUES ($1, $2, $3)
       ON CONFLICT (group_id, user_id) DO UPDATE SET items = EXCLUDED.items, updated_at = now()`,
      [found.id, req.user.id, JSON.stringify(items)],
    );
    return found;
  });
  await tellEveryone(group);
  res.status(204).end();
});

/** The host closes the group before checking out, so nobody changes it while they pay. */
groupRoutes.put('/:token/locked', async (req, res) => {
  const group = await findGroup({ query }, req.params.token);
  if (group.host_id !== req.user.id) throw new HttpError(403, 'Only the person who started the group order can do this.');
  if (group.order_id) throw new HttpError(409, 'This group order has already been placed.');
  await query('UPDATE group_orders SET locked = $1 WHERE id = $2', [req.body?.locked === true, group.id]);
  await tellEveryone(group);
  res.status(204).end();
});

/** Called inside the order's transaction. A group link that is not the host's own is ignored. */
export async function linkGroupOrder(db, token, hostId, orderId) {
  if (typeof token !== 'string') return null;
  const { rows: [group] } = await db.query(
    `UPDATE group_orders SET order_id = $1, locked = true WHERE token = $2 AND host_id = $3 AND order_id IS NULL AND ${OPEN} RETURNING id, token`,
    [orderId, token, hostId],
  );
  return group ?? null;
}

export async function tellGroupItWasOrdered(group, host) {
  for (const userId of await peopleIn(group.id)) {
    if (userId === host.id) continue;
    notifyUser(userId, { title: 'Your group order is placed', body: `${host.name.split(' ')[0]} ordered everyone's dishes.`, url: `/group/${group.token}` });
  }
  await tellEveryone(group);
}
