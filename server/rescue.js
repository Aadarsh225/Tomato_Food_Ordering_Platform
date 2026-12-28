import { randomBytes, randomInt } from 'node:crypto';
import { Router } from 'express';
import { requireRole } from './auth.js';
import { query, transaction } from './db.js';
import { offerToNearest } from './dispatch.js';
import { HttpError } from './errors.js';
import { distanceKm } from './geo.js';
import { isId } from './input.js';
import { notifyChange, notifyOwnPages, notifyUser } from './live.js';
import { ITEMS, addEvent, lockOrder } from './order-actions.js';
import { findAddress } from './orders.js';
import { lockCustomer } from './wallet.js';

export const rescueRoutes = Router();
const MINUTES = 10;
const NEAR_KM = 3;
/** Half the food's price, with delivery, tax and fees included. */
const rescuePrice = (subtotal) => Math.ceil(subtotal / 2);
const OPEN = "o.status = 'cancelled' AND o.rescue_until > now() AND NOT EXISTS (SELECT 1 FROM orders n WHERE n.rescued_from = o.id)";

/**
 * Offers a just-cancelled order to nearby customers when its food was already being cooked.
 * Call inside the cancelling transaction, with the order's status from before it was cancelled.
 */
export async function offerRescue(db, order) {
  if (!['preparing', 'ready'].includes(order.status)) return false;
  // The kitchen cannot make the whole order again.
  const { rowCount: ranOut } = await db.query('SELECT 1 FROM order_items WHERE order_id = $1 AND ran_out IS NOT NULL', [order.id]);
  if (ranOut) return false;
  await db.query(`UPDATE orders SET rescue_until = now() + make_interval(mins => $1), rescue_price = $2 WHERE id = $3`, [MINUTES, rescuePrice(order.subtotal), order.id]);
  return true;
}

/** Tells customers with a saved address near the restaurant. Call after the rescue is saved. */
export async function announceRescue(orderId) {
  const { rows: [o] } = await query('SELECT o.customer_id, o.rescue_price, r.name, r.lat, r.lng FROM orders o JOIN restaurants r ON r.id = o.restaurant_id WHERE o.id = $1', [orderId]);
  const { rows } = await query("SELECT a.user_id, a.lat, a.lng FROM addresses a JOIN users u ON u.id = a.user_id WHERE u.status <> 'blocked' AND a.user_id <> $1", [o.customer_id]);
  const near = new Set(rows.filter((a) => distanceKm(a, o) <= NEAR_KM).map((a) => a.user_id));
  for (const id of near) notifyOwnPages(id);
  for (const id of near) notifyUser(id, { title: 'Food Rescue nearby', body: `A cancelled order from ${o.name} for ₹${o.rescue_price}. Claim it within ${MINUTES} minutes.`, url: '/' });
}

rescueRoutes.use(requireRole('customer'));

/** Open rescues near one of the customer's addresses, each with the addresses it can go to. */
rescueRoutes.get('/', async (req, res) => {
  const [{ rows }, { rows: addresses }] = await Promise.all([
    query(
      `SELECT o.id, o.subtotal, o.rescue_price, o.rescue_until, o.restaurant_id, r.name AS restaurant_name, r.image AS restaurant_image, r.lat, r.lng, ${ITEMS}
       FROM orders o JOIN restaurants r ON r.id = o.restaurant_id WHERE ${OPEN} AND o.customer_id <> $1 ORDER BY o.rescue_until`,
      [req.user.id],
    ),
    query('SELECT id, label, line, lat, lng FROM addresses WHERE user_id = $1 ORDER BY id', [req.user.id]),
  ]);
  res.json(rows
    .map(({ lat, lng, ...o }) => ({ ...o, addresses: addresses.filter((a) => distanceKm(a, { lat, lng }) <= NEAR_KM).map(({ id, label, line }) => ({ id, label, line })) }))
    .filter((o) => o.addresses.length));
});

rescueRoutes.post('/:id/claim', async (req, res) => {
  if (!isId(req.params.id)) throw new HttpError(404, 'This rescue is not available.');
  const id = await transaction(async (db) => {
    await lockCustomer(db, req.user.id);
    const old = await lockOrder(db, req.params.id);
    const { rows: [open] } = await db.query(`SELECT r.lat, r.lng FROM orders o JOIN restaurants r ON r.id = o.restaurant_id WHERE o.id = $1 AND ${OPEN}`, [old.id]);
    if (!open || old.customer_id === req.user.id) throw new HttpError(409, 'Someone else rescued this order, or its time ran out.');
    const address = await findAddress(db, req.body?.addressId, req.user.id);
    if (!address) throw new HttpError(400, 'Choose a delivery address.');
    const km = distanceKm(address, open);
    if (km === null || km > NEAR_KM) throw new HttpError(400, `Rescued food goes only to addresses within ${NEAR_KM} km of the restaurant.`);
    // The kitchen carries on from where it was when the order was cancelled.
    const { rows: [last] } = await db.query("SELECT status FROM order_events WHERE order_id = $1 AND status <> 'cancelled' ORDER BY id DESC LIMIT 1", [old.id]);
    const { rows: [order] } = await db.query(
      `INSERT INTO orders (customer_id, restaurant_id, address, area, directions, lat, lng, distance_km, payment_method, payment_status,
         subtotal, discount, delivery_fee, tax, total, delivery_code, request_id, status, rescued_from)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'cod', 'pending', $9, $10, 0, 0, $11, $12, $13, $14, $15) RETURNING id`,
      [req.user.id, old.restaurant_id, address.line, address.area, address.directions, address.lat, address.lng, Math.round(km * 10) / 10,
        old.subtotal, old.subtotal - old.rescue_price, old.rescue_price, String(randomInt(10_000)).padStart(4, '0'), randomBytes(16).toString('hex'), last.status, old.id],
    );
    await db.query(
      `INSERT INTO order_items (order_id, menu_item_id, name, price, quantity, is_veg, size, addons, note, is_egg, spice)
       SELECT $1, menu_item_id, name, price, quantity, is_veg, size, addons, note, is_egg, spice FROM order_items WHERE order_id = $2`,
      [order.id, old.id],
    );
    await addEvent(db, order.id, last.status, 'Rescued from a cancelled order');
    await offerToNearest(db, order.id);
    return order.id;
  });
  notifyChange(req.user.id);
  res.status(201).json({ id });
});
