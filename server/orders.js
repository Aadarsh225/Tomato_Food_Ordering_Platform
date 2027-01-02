import { randomBytes, randomInt } from 'node:crypto';
import { Router } from 'express';
import { requireRole } from './auth.js';
import { unreadBy } from './chat.js';
import { pool, query, transaction } from './db.js';
import { HttpError } from './errors.js';
import { isId, readInt, text } from './input.js';
import { linkGroupOrder, tellGroupItWasOrdered } from './groups.js';
import { notifyChange, notifyUser } from './live.js';
import { refusePausedCity } from './city-pauses.js';
import { receiveCustomerPhoto } from './menu.js';
import { COD_REFUSAL_LIMIT, ITEMS, KITCHEN_NOTES, LATE_CREDIT, addEvent, cancelOrder, lockOrder, removeRanOut } from './order-actions.js';
import { confirmPayment, openPayment, paymentOptions, razorpayIsSetUp } from './payments.js';
import { MAX_TIP, availableDishes, priceCart, priceItem, readItems } from './pricing.js';
import { EDIT_HOURS, editReview, orderToRate, requireRateable, saveReview } from './reviews.js';
import { CLOSED_DATES, ETA, LARGE_NOTICE, OPEN_NOW, openSlots, orderEta, readSlot } from './schedule.js';
import { planRoute, trackingFor } from './tracking.js';
import { addEntry, lockCustomer, walletBalance } from './wallet.js';

export const orderRoutes = Router();

/** One of the customer's own saved addresses, or undefined. */
export async function findAddress(db, id, customerId) {
  if (!isId(id)) return undefined;
  const { rows } = await db.query('SELECT line, area, directions, lat, lng FROM addresses WHERE id = $1 AND user_id = $2', [id, customerId]);
  return rows[0];
}

// Open to visitors, so they can see the bill before logging in.
orderRoutes.post('/quote', async (req, res) => {
  const customerId = req.user?.role === 'customer' ? req.user.id : null;
  const address = customerId && await findAddress(pool, req.body?.addressId, customerId);
  res.json(await priceCart(pool, req.body, address, customerId));
});

/** Offers that work everywhere come first. With ?restaurantId=, only those that can be used there. */
orderRoutes.get('/coupons', async (req, res) => {
  const { restaurantId } = req.query;
  const { rows } = await query(
    `SELECT c.code, c.description, c.percent_off, c.max_discount, c.min_order, c.restaurant_id, r.name AS restaurant_name, r.image AS restaurant_image
     FROM coupons c LEFT JOIN restaurants r ON r.id = c.restaurant_id
     WHERE c.is_active AND (c.restaurant_id IS NULL OR ($1::int IS NULL AND ${OPEN_NOW}) OR c.restaurant_id = $1)
     ORDER BY c.restaurant_id IS NOT NULL, c.min_order, c.code`,
    [isId(restaurantId) ? restaurantId : null],
  );
  res.json(rows);
});

/** Delivery times that can be booked at a restaurant. */
orderRoutes.get('/slots', async (req, res) => {
  const { restaurantId } = req.query;
  const { rows } = isId(restaurantId) ? await query(`SELECT ${ETA}, opens_at, closes_at, ${CLOSED_DATES} FROM restaurants r WHERE r.id = $1`, [restaurantId]) : { rows: [] };
  if (!rows[0]) throw new HttpError(404, 'Restaurant not found.');
  res.json(openSlots(rows[0]));
});

const codAllowed = async (db, customerId) => (await db.query('SELECT cod_refusals < $1 AS ok FROM users WHERE id = $2', [COD_REFUSAL_LIMIT, customerId])).rows[0].ok;
const NO_COD = 'Cash on delivery is turned off for your account, because cash orders were refused at the door. Please pay online.';

orderRoutes.get('/payment-options', async (req, res) => res.json({ ...paymentOptions(), cod: await codAllowed(pool, req.user.id) }));

orderRoutes.use(requireRole('customer'));

/** What a customer can ask of the delivery agent. Leaving the food at the door needs the order paid first. */
const INSTRUCTIONS = ['door', 'no_bell', 'no_call'];

function readInstructions(value = []) {
  if (!Array.isArray(value) || value.length > INSTRUCTIONS.length || new Set(value).size !== value.length || !value.every((v) => INSTRUCTIONS.includes(v))) {
    throw new HttpError(400, 'Choose delivery instructions from the list.');
  }
  return value;
}

/** Someone else who will receive the food, or nulls. */
function readRecipient(value) {
  if (value === undefined || value === null) return [null, null];
  const name = text(value.name);
  const phone = text(value.phone);
  if (name.length < 2 || name.length > 60) throw new HttpError(400, "Enter the name of the person getting the food.");
  if (!/^[6-9]\d{9}$/.test(phone)) throw new HttpError(400, 'Enter their 10-digit Indian mobile number.');
  return [name, phone];
}

orderRoutes.post('/', async (req, res) => {
  const { id, group } = await placeOrder(req.user.id, req.body);
  notifyChange(req.user.id);
  if (group) await tellGroupItWasOrdered(group, req.user);
  planRoute(id);
  res.status(201).json({ id });
});

/**
 * Places a customer's order after checking everything at checkout again. Also used for daily lunch plans.
 * The same requestId gives back the same order. Returns the order ID, and the group order it completed, if any.
 */
export async function placeOrder(customerId, body = {}, now = Date.now()) {
  const req = { user: { id: customerId }, body };
  const { addressId, paymentMethod, requestId, total } = req.body ?? {};
  const note = text(req.body?.note);
  if (typeof requestId !== 'string' || !/^[a-f0-9]{32}$/.test(requestId)) throw new HttpError(400, 'Refresh the page and try again.');
  if (!['cod', 'online'].includes(paymentMethod)) throw new HttpError(400, 'Choose how you want to pay.');
  if (note.length > 200) throw new HttpError(400, 'Keep the note under 200 characters.');
  const instructions = readInstructions(req.body.instructions);
  const [recipientName, recipientPhone] = readRecipient(req.body.recipient);

  const findExisting = async (db) => {
    const { rows } = await db.query('SELECT id FROM orders WHERE customer_id = $1 AND request_id = $2', [req.user.id, requestId]);
    return rows[0]?.id;
  };

  let group = null;
  const id = await transaction(async (db) => {
    // First, so a customer's orders are placed one at a time and cannot spend the same wallet money.
    await lockCustomer(db, req.user.id);
    const existing = await findExisting(db);
    if (existing) return existing;

    const pickup = req.body.pickup === true;
    const address = pickup ? {} : await findAddress(db, addressId, req.user.id);
    if (!address) throw new HttpError(400, 'Choose a delivery address.');
    if (pickup && instructions.length) throw new HttpError(400, 'Delivery instructions are only for delivered orders.');

    // Locks dishes with a daily stock first, so two orders cannot both take the last one.
    await db.query('SELECT id FROM menu_items WHERE id = ANY($1::int[]) AND daily_stock IS NOT NULL ORDER BY id FOR UPDATE', [readItems(req.body.items).map((i) => i.id)]);
    const bill = await priceCart(db, req.body, address, req.user.id);
    if (!bill.restaurant.taking_orders) throw new HttpError(409, `${bill.restaurant.name} is closed right now.`);
    if (!bill.restaurant.is_open && !req.body.scheduledFor) throw new HttpError(409, `${bill.restaurant.name} is ${bill.restaurant.paused_until ? 'too busy for new orders' : 'closed'} now. Book a delivery for later.`);
    if (bill.unavailable.length) throw new HttpError(409, 'Some dishes are no longer available. Remove them from your cart to continue.');
    if (bill.min_order_short) throw new HttpError(409, `${bill.restaurant.name} delivers orders from ₹${bill.restaurant.min_order}. Add ₹${bill.min_order_short} more, or choose takeaway.`);
    if (bill.coupon_error) throw new HttpError(409, bill.coupon_error);
    if (bill.total !== total) throw new HttpError(409, `The total has changed to ₹${bill.total}. Check the bill and order again.`);

    if (bill.large_order && !req.body.scheduledFor) throw new HttpError(409, bill.large_order);
    const { scheduledFor, startsAt } = readSlot(req.body.scheduledFor, bill.restaurant, now, bill.large_order ? LARGE_NOTICE : undefined);
    if (!pickup) await refusePausedCity(db, bill.restaurant, scheduledFor);

    // Paid online, the order waits for the payment before the restaurant sees it.
    const isCovered = bill.total === 0;
    if (paymentMethod === 'cod' && !isCovered && !await codAllowed(db, req.user.id)) throw new HttpError(409, NO_COD);
    if (instructions.includes('door') && paymentMethod === 'cod' && !isCovered) throw new HttpError(400, 'Pay online to have the food left at the door.');
    const gateway = isCovered ? 'wallet' : paymentMethod === 'online' ? paymentOptions().online : null;
    const mustPayFirst = gateway !== null && !isCovered;
    const { rows: [order] } = await db.query(
      `INSERT INTO orders (customer_id, restaurant_id, address, area, note, payment_method, payment_status,
         subtotal, discount, delivery_fee, tax, total, coupon_code, delivery_code, request_id, lat, lng, distance_km, tip, scheduled_for, starts_at, gateway, status,
         wallet_used, gold_discount, gold_saved, fees, agent_bonus, directions, instructions, recipient_name, recipient_phone, deal_discount, deal_text, pickup, promised_by, no_cutlery)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32, $33, $34, $35,
         CASE WHEN NOT $35 THEN coalesce($20::timestamptz, now() + make_interval(mins => $36)) END, $37)
       ON CONFLICT (customer_id, request_id) DO NOTHING RETURNING id`,
      [req.user.id, bill.restaurant.id, pickup ? 'Pickup at the restaurant' : address.line, pickup ? 'Pickup' : address.area, note, isCovered ? 'online' : paymentMethod, isCovered ? 'paid' : 'pending',
        bill.subtotal, bill.discount, bill.delivery_fee, bill.tax, bill.total, bill.coupon_code,
        String(randomInt(10_000)).padStart(4, '0'), requestId, address.lat ?? null, address.lng ?? null, bill.distance_km, bill.tip, scheduledFor, startsAt, gateway, mustPayFirst ? 'awaiting_payment' : 'placed',
        bill.wallet_used, bill.gold_discount, bill.gold_saved, JSON.stringify(bill.fees), bill.agent_bonus, address.directions ?? '', instructions, recipientName, recipientPhone, bill.deal_discount, bill.deal_text, pickup, bill.restaurant.eta_minutes, req.body.noCutlery === true],
    );
    if (!order) return findExisting(db);

    for (const line of bill.lines) {
      await db.query(
        'INSERT INTO order_items (order_id, menu_item_id, name, price, quantity, is_veg, size, addons, note, is_egg, spice) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)',
        [order.id, line.id, line.name, line.price, line.quantity, line.is_veg, line.size, line.addons, line.note, line.is_egg, line.spice],
      );
    }
    if (bill.wallet_used) await addEntry(db, req.user.id, -bill.wallet_used, 'order', order.id);
    if (!mustPayFirst) await addEvent(db, order.id, 'placed', 'Order placed');
    group = await linkGroupOrder(db, req.body.groupToken, req.user.id, order.id);
    return order.id;
  });
  return { id, group };
}

const orderSelect = `
  SELECT o.id, o.status, o.pickup, o.no_cutlery, o.waiting_since, o.address, o.area, o.directions, o.instructions, o.recipient_name, o.recipient_phone, o.note, o.payment_method, o.payment_status, o.gateway, o.subtotal, o.deal_discount, o.deal_text, o.discount, o.gold_discount, o.gold_saved, o.wallet_used,
    o.distance_km, o.delivery_fee, o.fees, o.tax, o.tip, o.tip_after, o.total, o.items_refund, o.coupon_code, o.rescued_from, o.delivery_code, o.cancel_reason, o.created_at, o.restaurant_id,
    r.name AS restaurant_name, r.image AS restaurant_image, r.area AS restaurant_area, r.lat AS restaurant_lat, r.lng AS restaurant_lng, ${orderEta('o')} AS eta_minutes, o.ready_by, o.scheduled_for, o.promised_by, ${LATE_CREDIT} AS late_credit,
    (SELECT w.amount FROM wallet_entries w WHERE w.order_id = o.id AND w.kind = 'late') AS late_refund,
    a.name AS agent_name, a.vehicle AS agent_vehicle, CASE WHEN o.status NOT IN ('delivered', 'cancelled') THEN a.phone END AS agent_phone, o.delivered_at,
    CASE WHEN o.status = 'delivered' THEN o.door_photo END AS door_photo,
    o.status = 'picked_up' AND EXISTS (SELECT 1 FROM orders f WHERE f.id = o.trip_after AND f.status = 'picked_up') AS stop_before, o.trip_extra_km,
    ${ITEMS}, ${unreadBy('customer')}, ${KITCHEN_NOTES},
    (SELECT json_build_object('rating', v.rating, 'agent_rating', v.agent_rating, 'comment', v.comment, 'photos', v.photos, 'reply', v.reply, 'edited_at', v.edited_at,
       'editable', v.created_at > now() - make_interval(hours => ${EDIT_HOURS}))
     FROM reviews v WHERE v.order_id = o.id) AS review
  FROM orders o JOIN restaurants r ON r.id = o.restaurant_id LEFT JOIN users a ON a.id = o.agent_id
  WHERE o.customer_id = $1`;

/** Orders on their way, for the bar shown on every page. */
orderRoutes.get('/active', async (req, res) => {
  const { rows } = await query(`${orderSelect} AND o.status IN ('placed', 'confirmed', 'preparing', 'ready', 'picked_up') ORDER BY o.id DESC LIMIT 3`, [req.user.id]);
  res.json(rows);
});

/** The latest 100 orders, or with ?q= those whose restaurant, a dish or the order number matches. */
orderRoutes.get('/', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase().slice(0, 60) : '';
  const { rows } = q
    ? await query(
      `${orderSelect} AND (strpos(lower(r.name), $2) > 0 OR '#' || o.id = $2 OR o.id::text = $2
         OR EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = o.id AND strpos(lower(i.name), $2) > 0))
       ORDER BY o.id DESC LIMIT 100`,
      [req.user.id, q],
    )
    : await query(`${orderSelect} ORDER BY o.id DESC LIMIT 100`, [req.user.id]);
  res.json(rows);
});

orderRoutes.get('/to-rate', async (req, res) => res.json(await orderToRate(req.user.id)));

orderRoutes.get('/:id', async (req, res) => {
  const { rows } = isId(req.params.id) ? await query(`${orderSelect} AND o.id = $2`, [req.user.id, req.params.id]) : { rows: [] };
  if (!rows[0]) throw new HttpError(404, 'Order not found.');
  const events = await query('SELECT status, created_at FROM order_events WHERE order_id = $1 ORDER BY id', [rows[0].id]);
  const o = rows[0];
  const canTip = o.status === 'delivered' && Boolean(o.agent_name) && !o.tip_after && new Date(o.delivered_at) > Date.now() - TIP_DAYS * 86_400_000;
  res.json({ ...o, events: events.rows, tracking: await trackingFor(o.id), can_tip: canTip, can_pay_demo: !razorpayIsSetUp() });
});

/** A link for following the order without logging in. Asking again gives the same link. */
orderRoutes.post('/:id/share', async (req, res) => {
  const { rows: [o] } = isId(req.params.id) ? await query(
    `UPDATE orders SET share_token = COALESCE(share_token, $1)
     WHERE id = $2 AND customer_id = $3 AND status IN ('placed', 'confirmed', 'preparing', 'ready', 'picked_up') RETURNING share_token`,
    [randomBytes(18).toString('base64url'), req.params.id, req.user.id],
  ) : { rows: [] };
  if (!o) throw new HttpError(404, 'Only an order on its way can be shared.');
  res.json({ token: o.share_token });
});

/** A past order as a new cart, at current prices. Dishes no longer offered are named in `missing`. */
orderRoutes.get('/:id/again', async (req, res) => {
  const { rows: [order] } = isId(req.params.id)
    ? await query('SELECT r.id, r.name FROM orders o JOIN restaurants r ON r.id = o.restaurant_id WHERE o.id = $1 AND o.customer_id = $2', [req.params.id, req.user.id])
    : { rows: [] };
  if (!order) throw new HttpError(404, 'Order not found.');
  const { rows: ordered } = await query('SELECT menu_item_id, name, size, addons, quantity, note, price, spice FROM order_items WHERE order_id = $1 ORDER BY id', [req.params.id]);
  const dishes = await availableDishes(pool, order.id, ordered.map((item) => item.menu_item_id).filter(Boolean));
  const items = [];
  const missing = [];
  // What costs more than it did then, so the customer is not surprised at checkout.
  const dearer = [];
  for (const past of ordered) {
    const dish = dishes.get(past.menu_item_id);
    // A spice level the kitchen no longer offers is dropped rather than losing the dish.
    const item = priceItem(dish, { ...past, spice: dish?.spice_levels ? past.spice : null });
    if (item) items.push({ ...item, quantity: past.quantity });
    else missing.push(past.name);
    if (item && item.price > past.price) dearer.push({ name: past.name, was: past.price, now: item.price });
  }
  res.json({ restaurant: order, items, missing, dearer });
});

async function lockMyOrder(db, req) {
  const order = isId(req.params.id) ? await lockOrder(db, req.params.id) : null;
  if (order?.customer_id !== req.user.id) throw new HttpError(404, 'Order not found.');
  return order;
}

async function findMyOrder(req) {
  const { rows } = isId(req.params.id) ? await query('SELECT * FROM orders WHERE id = $1 AND customer_id = $2', [req.params.id, req.user.id]) : { rows: [] };
  if (!rows[0]) throw new HttpError(404, 'Order not found.');
  return rows[0];
}

orderRoutes.post('/:id/payment', async (req, res) => res.json(await openPayment(await findMyOrder(req), req.user)));

orderRoutes.post('/:id/payment/confirm', async (req, res) => {
  await confirmPayment(await findMyOrder(req), req.body);
  res.status(204).end();
});

/** Why a customer may say they cancelled. Optional. */
export const CANCEL_WHY = ['changed_mind', 'mistake', 'too_long', 'wrong_details'];

orderRoutes.post('/:id/cancel', async (req, res) => {
  const why = req.body?.why ?? null;
  if (why !== null && !CANCEL_WHY.includes(why)) throw new HttpError(400, 'Choose a reason from the list.');
  await transaction(async (db) => {
    const order = await lockMyOrder(db, req);
    if (!['awaiting_payment', 'placed'].includes(order.status)) throw new HttpError(409, 'This order has been confirmed, so it can no longer be cancelled here.');
    await cancelOrder(db, order.id, 'Cancelled by the customer');
    await db.query('UPDATE orders SET cancel_why = $1 WHERE id = $2', [why, order.id]);
  });
  notifyChange(req.user.id);
  res.status(204).end();
});

/** The customer's answer when a dish has run out: drop it for a refund, or cancel the whole order. */
orderRoutes.post('/:id/ran-out', async (req, res) => {
  const { answer } = req.body ?? {};
  if (!['remove', 'cancel'].includes(answer)) throw new HttpError(400, 'Choose to remove the dish or cancel the order.');
  const refund = await transaction(async (db) => {
    await lockCustomer(db, req.user.id);
    const order = await lockMyOrder(db, req);
    const { rowCount: waiting } = await db.query("SELECT 1 FROM order_items WHERE order_id = $1 AND ran_out = 'waiting'", [order.id]);
    if (!waiting || !['placed', 'confirmed', 'preparing'].includes(order.status)) throw new HttpError(409, 'This order has already moved on. The page is now up to date.');
    if (answer === 'remove') return removeRanOut(db, order);
    await cancelOrder(db, order.id, 'A dish ran out and you cancelled the order');
    return 0;
  });
  notifyChange(req.user.id);
  res.json({ refund });
});

const TIP_DAYS = 7;
// Once per order, within a week of delivery. It goes straight to the agent's earnings.
orderRoutes.post('/:id/tip', async (req, res) => {
  const amount = readInt(req.body?.amount, 'The tip', 10, MAX_TIP);
  const { from } = req.body;
  if (!['wallet', 'demo'].includes(from)) throw new HttpError(400, 'Choose how you want to pay.');
  // shortcut: with Razorpay set up, only the wallet can pay a tip; add a Razorpay order here before going live.
  if (from === 'demo' && razorpayIsSetUp()) throw new HttpError(409, 'Pay the tip from your wallet.');
  const order = await transaction(async (db) => {
    await lockCustomer(db, req.user.id);
    const o = await lockMyOrder(db, req);
    if (o.status !== 'delivered' || !o.agent_id || o.delivered_at < Date.now() - TIP_DAYS * 86_400_000) throw new HttpError(409, `You can add a tip for ${TIP_DAYS} days after a delivery.`);
    if (o.tip_after) throw new HttpError(409, 'You have already added a tip for this delivery.');
    if (from === 'wallet') {
      if (await walletBalance(db, req.user.id) < amount) throw new HttpError(409, 'Your wallet does not have enough money.');
      await addEntry(db, req.user.id, -amount, 'tip', o.id);
    }
    await db.query('UPDATE orders SET tip_after = $1, agent_earning = agent_earning + $1 WHERE id = $2', [amount, o.id]);
    return o;
  });
  notifyChange(req.user.id);
  notifyUser(order.agent_id, { title: `You got a ₹${amount} tip`, body: `${req.user.name.split(' ')[0]} added it after delivery, for order #${order.id}.`, url: '/agent/earnings' });
  res.status(204).end();
});

orderRoutes.post('/:id/photos', async (req, res, next) => {
  await requireRateable(await findMyOrder(req));
  next();
}, receiveCustomerPhoto);

orderRoutes.post('/:id/review', async (req, res) => {
  await transaction(async (db) => saveReview(db, await lockMyOrder(db, req), req.body));
  notifyChange(req.user.id);
  res.status(204).end();
});

orderRoutes.put('/:id/review', async (req, res) => {
  await transaction(async (db) => editReview(db, await lockMyOrder(db, req), req.body));
  notifyChange(req.user.id);
  res.status(204).end();
});
