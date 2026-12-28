import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { requireRole } from './auth.js';
import { query, transaction } from './db.js';
import { HttpError } from './errors.js';
import { notifyOwnPages, notifyUser } from './live.js';
import { availableDishes, priceItem, readItems } from './pricing.js';
import { addEntry, lockCustomer, walletBalance } from './wallet.js';

export const groupRoutes = Router();
groupRoutes.use(requireRole('customer'));
const MAX_PEOPLE = 15;
// A group is for one meal, so an old link stops working. Once ordered, it stays a week so friends can pay their shares.
const OPEN = "created_at > now() - CASE WHEN order_id IS NULL THEN interval '1 day' ELSE interval '7 days' END";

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

/** Everyone's dishes at today's menu prices, host first. */
async function priceMembers(db, group) {
  const { rows: members } = await db.query(
    `SELECT u.id, u.name, m.items, m.share, m.paid_at FROM group_order_members m JOIN users u ON u.id = m.user_id
     WHERE m.group_id = $1 ORDER BY u.id = $2 DESC, m.updated_at`,
    [group.id, group.host_id],
  );
  const dishes = await availableDishes(db, group.restaurant_id, members.flatMap((m) => m.items.map((i) => i.id)));
  return members.map((m) => {
    const lines = m.items.map((item) => {
      const line = priceItem(dishes.get(item.id), item);
      return line ? { ...line, quantity: item.quantity } : { id: item.id, quantity: item.quantity, size: item.size, addons: item.addons, spice: item.spice, unavailable: true };
    });
    return { ...m, lines, subtotal: lines.reduce((sum, l) => sum + (l.price ?? 0) * l.quantity, 0) };
  });
}

/** Worked out here so nobody can change what others see. */
groupRoutes.get('/:token', async (req, res) => {
  const group = await findGroup({ query }, req.params.token);
  const { rows: [restaurant] } = await query('SELECT id, name FROM restaurants WHERE id = $1', [group.restaurant_id]);
  const people = (await priceMembers({ query }, group)).map((m) => ({
    id: m.id, name: m.name, isMe: m.id === req.user.id, lines: m.lines, subtotal: m.subtotal, share: m.share, paid: m.id === group.host_id || Boolean(m.paid_at),
  }));
  const { rows: [order] } = group.order_id ? await query('SELECT id, status FROM orders WHERE id = $1', [group.order_id]) : { rows: [] };
  res.json({
    restaurant, host: people.find((p) => p.id === group.host_id)?.name, isHost: group.host_id === req.user.id,
    locked: group.locked, ordered: Boolean(order), delivered: order?.status === 'delivered', orderId: group.host_id === req.user.id ? order?.id : undefined, people,
  });
});

/** A friend pays their share of a delivered group order to the host, from their wallet. */
groupRoutes.post('/:token/pay', async (req, res) => {
  const { group, share } = await transaction(async (db) => {
    const group = await findGroup(db, req.params.token, true);
    if (group.host_id === req.user.id) throw new HttpError(409, 'You placed this order, so you have nothing to pay.');
    const { rows: [order] } = await db.query('SELECT status FROM orders WHERE id = $1', [group.order_id]);
    if (order?.status !== 'delivered') throw new HttpError(409, 'Shares can be paid once the order is delivered.');
    const { rows: [member] } = await db.query('SELECT share, paid_at FROM group_order_members WHERE group_id = $1 AND user_id = $2', [group.id, req.user.id]);
    if (!member?.share) throw new HttpError(409, 'You have no share to pay in this group order.');
    if (member.paid_at) throw new HttpError(409, 'You have already paid your share.');
    await lockCustomer(db, req.user.id);
    if (await walletBalance(db, req.user.id) < member.share) throw new HttpError(409, `Your wallet does not have ₹${member.share}. Add money to your wallet first.`);
    await addEntry(db, req.user.id, -member.share, 'split_sent');
    await addEntry(db, group.host_id, member.share, 'split');
    await db.query('UPDATE group_order_members SET paid_at = now() WHERE group_id = $1 AND user_id = $2', [group.id, req.user.id]);
    return { group, share: member.share };
  });
  notifyUser(group.host_id, { title: `${req.user.name.split(' ')[0]} paid you ₹${share}`, body: 'Their share of the group order is in your wallet.', url: '/wallet' });
  await tellEveryone(group);
  res.status(204).end();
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
    `UPDATE group_orders SET order_id = $1, locked = true WHERE token = $2 AND host_id = $3 AND order_id IS NULL AND ${OPEN} RETURNING id, token, restaurant_id`,
    [orderId, token, hostId],
  );
  if (!group) return null;
  // Each person's share of what was paid follows what their dishes cost, so delivery, taxes and offers are split fairly.
  const people = await priceMembers(db, { ...group, host_id: hostId });
  const { rows: [{ paid }] } = await db.query('SELECT total + wallet_used AS paid FROM orders WHERE id = $1', [orderId]);
  const dishes = people.reduce((sum, p) => sum + p.subtotal, 0);
  for (const p of people.slice(1)) {
    const share = dishes ? Math.round((paid * p.subtotal) / dishes) : 0;
    await db.query('UPDATE group_order_members SET share = $1 WHERE group_id = $2 AND user_id = $3', [share || null, group.id, p.id]);
  }
  return group;
}

export async function tellGroupItWasOrdered(group, host) {
  for (const userId of await peopleIn(group.id)) {
    if (userId === host.id) continue;
    notifyUser(userId, { title: 'Your group order is placed', body: `${host.name.split(' ')[0]} ordered everyone's dishes.`, url: `/group/${group.token}` });
  }
  await tellEveryone(group);
}
