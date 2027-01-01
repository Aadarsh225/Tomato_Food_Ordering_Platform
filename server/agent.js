import { Router } from 'express';
import { weekOfEarnings } from './agent-earnings.js';
import { CASH_LIMIT, cashInHand, depositCash } from './cash.js';
import { requireRole } from './auth.js';
import { unreadBy } from './chat.js';
import { query, transaction } from './db.js';
import { OFFER_SECONDS, goOffline, offerToNearest } from './dispatch.js';
import { HttpError } from './errors.js';
import { cityOf, citySql, distanceKm, readPin } from './geo.js';
import { isId, text } from './input.js';
import { todaysIncentives } from './incentives.js';
import { bookShift, cancelShift, onShift, shiftNow, shiftsFor } from './shifts.js';
import { notifyAccount, notifyChange, notifyUser } from './live.js';
import { kitchenPeople } from './notify.js';
import { ACTIVE, COD_REFUSAL_LIMIT, ITEMS, MAX_CODE_ATTEMPTS, OFFERABLE, addEvent, cancelOrder, completeDelivery, lockAgent, lockOrder } from './order-actions.js';
import { agentEarning } from './pricing.js';
import { askForHelp, cancelHelp, openAlert } from './alerts.js';
import { BICYCLE_MAX_KM, VEHICLES, vehicleFits } from './schedule.js';
import { requirePapers } from './documents.js';
import { agentRating } from './reviews.js';
import { createLimiter } from './limiter.js';
import { readPhotoBody, savePhoto } from './menu.js';
import { directionsFor, planRoute, saveLocation, trackingFor } from './tracking.js';
import { tripCandidates, tripOffer } from './trips.js';

export const agentRoutes = Router();
agentRoutes.use(requireRole('agent'), (req, res, next) => {
  if (req.user.status !== 'active') throw new HttpError(403, 'An admin has not approved your account yet.');
  next();
});
agentRoutes.param('id', (req, res, next, id) => next(isId(id) ? undefined : new HttpError(404, 'Order not found.')));

const TODAY = "date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'";

agentRoutes.get('/', async (req, res) => {
  const me = req.user.id;
  const shift = shiftNow();
  const [agent, delivery, history, earnings, incentives] = await Promise.all([
    query(`SELECT is_online, lat, lng, CASE WHEN break_until > now() THEN break_until END AS break_until, ${agentRating('users.id')} AS rating, ${cashInHand('users.id')} AS cash, ${onShift('users.id', '$2')} AS on_shift FROM users WHERE id = $1`, [me, shift?.key ?? null]),
    query(
      `SELECT o.id, o.status, o.address, o.area, o.directions, o.instructions, o.recipient_name, o.recipient_phone, o.lat, o.lng, o.note, o.payment_method, o.payment_status, o.total, o.agent_earning, o.tip, o.scheduled_for, o.distance_km, o.ready_by, o.agent_arrived_at, o.pin_reported_at, o.pickup_rating,
         o.code_attempts >= $3 AS code_locked, o.waiting_since + make_interval(mins => $4) AS can_return_at, r.name AS restaurant_name, r.area AS restaurant_area, r.lat AS restaurant_lat, r.lng AS restaurant_lng,
         c.name AS customer_name, c.phone AS customer_phone, ${ITEMS}, ${unreadBy('agent')}
       FROM orders o JOIN restaurants r ON r.id = o.restaurant_id JOIN users c ON c.id = o.customer_id
       WHERE o.agent_id = $1 AND o.status = ANY($2) ORDER BY o.trip_after IS NOT NULL, o.id`,
      [me, ACTIVE, MAX_CODE_ATTEMPTS, WAIT_MINUTES],
    ),
    query(
      `SELECT o.id, o.area, o.agent_earning, o.delivered_at, r.name AS restaurant_name
       FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
       WHERE o.agent_id = $1 AND o.status = 'delivered' ORDER BY o.delivered_at DESC LIMIT 20`,
      [me],
    ),
    query(
      `SELECT coalesce(sum(agent_earning), 0)::int + (SELECT coalesce(sum(amount), 0)::int FROM agent_bonuses WHERE agent_id = $1) AS total, count(*)::int AS deliveries,
         coalesce(sum(agent_earning) FILTER (WHERE delivered_at >= ${TODAY}), 0)::int
           + (SELECT coalesce(sum(amount), 0)::int FROM agent_bonuses WHERE agent_id = $1 AND day = (now() AT TIME ZONE 'Asia/Kolkata')::date) AS today,
         count(*) FILTER (WHERE delivered_at >= ${TODAY})::int AS today_deliveries
       FROM orders WHERE agent_id = $1 AND status = 'delivered'`,
      [me],
    ),
    todaysIncentives({ query }, me),
  ]);

  const { is_online, rating, lat, lng, cash, on_shift, break_until } = agent.rows[0];
  // The customer's name, phone and full address stay hidden until the agent accepts.
  const offers = is_online && !break_until && !delivery.rows.length
    ? await query(
      `SELECT o.id, o.status, o.area, o.payment_method, o.total, o.tip, o.agent_bonus, o.scheduled_for, r.name AS restaurant_name, r.area AS restaurant_area,
         o.offered_to IS NOT NULL AND o.offer_expires_at IS NULL AS is_direct, o.distance_km, o.ready_by, r.lat, r.lng,
         CASE WHEN o.offer_expires_at IS NOT NULL THEN greatest(0, extract(epoch FROM o.offer_expires_at - now()))::float END AS seconds_left, ${ITEMS}
       FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
       WHERE o.status = ANY($2) AND o.agent_id IS NULL AND (o.offered_to IS NULL OR o.offered_to = $1) AND NOT o.pickup
         AND NOT EXISTS (SELECT 1 FROM order_rejections j WHERE j.order_id = o.id AND j.agent_id = $1 AND NOT j.missed)
         AND (o.payment_method <> 'cod' OR $3)
         AND ${citySql('r.lat', 'r.lng')} IS NOT DISTINCT FROM (SELECT city FROM users WHERE id = $1)
         AND (SELECT ${vehicleFits('u', 'o')} FROM users u WHERE u.id = $1)
       ORDER BY o.offered_to IS NULL, o.id LIMIT 20`,
      [me, OFFERABLE, cash < CASH_LIMIT],
    )
    : { rows: [] };
  const offerList = offers.rows.map(({ lat: fromLat, lng: fromLng, ...offer }) => ({
    ...offer,
    seconds_total: OFFER_SECONDS,
    earning: agentEarning(offer.distance_km) + offer.tip + offer.agent_bonus,
    pickup_km: distanceKm({ lat, lng }, { lat: fromLat, lng: fromLng }),
  }));
  // Two orders on one trip are delivered in turn: the second waits as the next stop.
  const [current, next] = delivery.rows;
  if (current) current.tracking = await trackingFor(current.id);
  const nextStop = next ? { id: next.id, area: next.area, customer_name: next.recipient_name ?? next.customer_name } : null;
  const tripOfferNow = current && !next ? await tripOffer({ query }, me) : null;
  res.json({ is_online, break_until, rating, delivery: current ?? null, next_stop: nextStop, trip_offer: tripOfferNow, position: lat === null ? null : { lat, lng }, offers: offerList, history: history.rows, earnings: earnings.rows[0], incentives, cash: { in_hand: cash, limit: CASH_LIMIT }, shift: on_shift ? shift : null, help: await openAlert(me) });
});

/** A demo deposit of all the cash the agent holds. */
agentRoutes.post('/cash/deposit', async (req, res) => {
  const amount = await transaction((db) => depositCash(db, req.user.id));
  notifyChange();
  res.json({ amount });
});

/** How often customers praised the agent for each thing in the last 90 days, most first. */
agentRoutes.get('/compliments', async (req, res) => {
  const { rows } = await query(
    `SELECT c AS kind, count(*)::int AS count FROM reviews v JOIN orders o ON o.id = v.order_id, unnest(v.agent_compliments) c
      WHERE o.agent_id = $1 AND v.created_at > now() - interval '90 days' GROUP BY c ORDER BY count(*) DESC, c`,
    [req.user.id],
  );
  res.json(rows);
});

agentRoutes.get('/shifts', async (req, res) => res.json(await shiftsFor(req.user.id)));
agentRoutes.post('/shifts', async (req, res) => { await bookShift(req.user.id, req.body); res.status(204).end(); });
agentRoutes.delete('/shifts', async (req, res) => { await cancelShift(req.user.id, req.body); res.status(204).end(); });

agentRoutes.get('/earnings', async (req, res) => res.json(await weekOfEarnings(req.user.id, Number(req.query.weeksAgo ?? 0))));

agentRoutes.get('/orders/:id/directions', async (req, res) => res.json(await directionsFor(req.params.id, req.user.id)));

/** An agent changes what they ride, while offline and between deliveries. */
agentRoutes.put('/vehicle', async (req, res) => {
  const { vehicle } = req.body ?? {};
  if (!VEHICLES.includes(vehicle)) throw new HttpError(400, 'Choose your vehicle.');
  await transaction(async (db) => {
    const agent = await lockAgent(db, req.user.id);
    if (agent.is_online) throw new HttpError(409, 'Go offline to change your vehicle.');
    if (agent.isBusy) throw new HttpError(409, 'Finish your current delivery first.');
    await db.query('UPDATE users SET vehicle = $1 WHERE id = $2', [vehicle, agent.id]);
  });
  notifyAccount(req.user.id);
  res.status(204).end();
});

agentRoutes.put('/online', async (req, res) => {
  const { online } = req.body ?? {};
  if (typeof online !== 'boolean') throw new HttpError(400, 'Choose online or offline.');
  if (online) await requirePapers({ query }, req.user.id, 'Your driving licence or vehicle registration has expired or is waiting to be checked. See Documents.');
  if (online) await query("UPDATE users SET is_online = TRUE WHERE id = $1 AND status = 'active'", [req.user.id]);
  else await goOffline(req.user.id);
  notifyChange();
  res.status(204).end();
});

export const BREAK_MINUTES = [15, 30];

/** A short break: still online, but offered nothing until it ends. Not during a delivery. */
agentRoutes.put('/break', async (req, res) => {
  const minutes = req.body?.minutes;
  if (!BREAK_MINUTES.includes(minutes)) throw new HttpError(400, `Choose a break of ${BREAK_MINUTES.join(' or ')} minutes.`);
  await transaction(async (db) => {
    const agent = await lockAgent(db, req.user.id);
    if (!agent.is_online) throw new HttpError(409, 'You are offline already.');
    if (agent.isBusy) throw new HttpError(409, 'Finish your current delivery first.');
    await db.query('UPDATE users SET break_until = now() + make_interval(mins => $2) WHERE id = $1', [agent.id, minutes]);
    // An order offered to them goes to someone else.
    await db.query('UPDATE orders SET offer_expires_at = now() WHERE offered_to = $1 AND offer_expires_at IS NOT NULL', [agent.id]);
  });
  notifyChange();
  res.status(204).end();
});

agentRoutes.delete('/break', async (req, res) => {
  await query('UPDATE users SET break_until = NULL WHERE id = $1', [req.user.id]);
  notifyChange();
  res.status(204).end();
});

/** The emergency button. Works online or offline, with or without a delivery. */
/** Cells of 0.01 degrees, about 1.1 km, so a count never points at one place. The query rounds to 2 decimals to match. */
const CELL = 0.01;
/**
 * Where orders came from in the last hour in the agent's city, so they can wait nearer to them: counted by where the
 * restaurant is, as that is where agents pick up. Only counts per cell, each named after its restaurants' usual area.
 */
agentRoutes.get('/busy-areas', async (req, res) => {
  const { rows } = await query(
    `SELECT round(r.lat::numeric, 2)::float AS lat, round(r.lng::numeric, 2)::float AS lng, count(*)::int AS orders, mode() WITHIN GROUP (ORDER BY r.area) AS area
     FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
     WHERE o.created_at > now() - interval '1 hour' AND o.status <> 'awaiting_payment' AND ${citySql('r.lat', 'r.lng')} = $1
     GROUP BY 1, 2 ORDER BY orders DESC, area LIMIT 20`,
    [req.user.city],
  );
  res.json({ cell: CELL, areas: rows });
});

agentRoutes.post('/help', async (req, res) => res.status(201).json(await askForHelp(req.user, req.body)));
agentRoutes.post('/help/safe', async (req, res) => { await cancelHelp(req.user.id); res.status(204).end(); });

/** Where an agent is while waiting for work. Used to offer them nearby orders first. */
agentRoutes.put('/position', async (req, res) => {
  const pin = readPin(req.body, 'You are outside the cities Tomato delivers in, so your location was not saved.');
  const { rowCount } = await query('UPDATE users SET lat = $1, lng = $2 WHERE id = $3 AND is_online', [...pin, req.user.id]);
  if (!rowCount) throw new HttpError(409, 'Go online first.');
  notifyChange();
  res.status(204).end();
});

/** Locks an order that is still on offer to this agent. */
async function lockOffer(db, orderId, agentId) {
  const order = await lockOrder(db, orderId);
  const onOffer = OFFERABLE.includes(order.status) && !order.pickup && !order.agent_id && (!order.offered_to || order.offered_to === agentId);
  if (!onOffer) throw new HttpError(409, 'This order is no longer available.');
  return order;
}

agentRoutes.post('/orders/:id/accept', async (req, res) => {
  const customerId = await transaction(async (db) => {
    const order = await lockOffer(db, req.params.id, req.user.id);
    const agent = await lockAgent(db, req.user.id);
    if (!agent.is_online) throw new HttpError(409, 'Go online to accept orders.');
    if (agent.isBusy) throw new HttpError(409, 'Finish your current delivery first.');
    if (agent.on_break) throw new HttpError(409, 'End your break to take orders.');
    const { rows: [restaurant] } = await db.query('SELECT lat, lng FROM restaurants WHERE id = $1', [order.restaurant_id]);
    if (cityOf(restaurant) !== agent.city) throw new HttpError(409, 'This order is in another city.');
    if (agent.vehicle === 'Bicycle' && !(order.distance_km <= BICYCLE_MAX_KM)) throw new HttpError(409, `This trip is too long for a bicycle. Bicycles take trips of up to ${BICYCLE_MAX_KM} km.`);
    if (order.payment_method === 'cod') {
      const { rows: [{ cash }] } = await db.query(`SELECT ${cashInHand('$1::int')} AS cash`, [agent.id]);
      if (cash >= CASH_LIMIT) throw new HttpError(409, `You are holding ₹${cash} in cash. Deposit it before taking cash orders.`);
    }
    await db.query('UPDATE orders SET agent_id = $1, offered_to = NULL, offer_expires_at = NULL, agent_earning = $2 WHERE id = $3', [agent.id, agentEarning(order.distance_km) + order.tip + order.agent_bonus, order.id]);
    return order.customer_id;
  });
  notifyChange(customerId);
  // Tried again here in case the routing service was down when the order was placed.
  planRoute(req.params.id);
  res.status(204).end();
});

/** Takes a second ready order from the same restaurant along on the trip just started. It leaves with the agent now. */
agentRoutes.post('/orders/:id/add-to-trip', async (req, res) => {
  const customerId = await transaction(async (db) => {
    const order = await lockOffer(db, req.params.id, req.user.id);
    const agent = await lockAgent(db, req.user.id);
    if (!agent.is_online) throw new HttpError(409, 'Go online to accept orders.');
    const fit = (await tripCandidates(db, agent.id)).find((o) => o.id === order.id);
    if (!fit) throw new HttpError(409, 'This order no longer fits your trip.');
    await db.query(
      "UPDATE orders SET agent_id = $1, offered_to = NULL, offer_expires_at = NULL, agent_earning = $2, status = 'picked_up', trip_after = $3, trip_extra_km = $4 WHERE id = $5",
      [agent.id, agentEarning(order.distance_km) + order.tip + order.agent_bonus, fit.first_id, fit.detour_km, order.id],
    );
    await addEvent(db, order.id, 'picked_up', 'Your order is on the way, with one stop before yours');
    return order.customer_id;
  });
  notifyChange(customerId);
  planRoute(req.params.id);
  res.status(204).end();
});

agentRoutes.put('/orders/:id/location', async (req, res) => {
  await saveLocation(req.params.id, req.user.id, req.body);
  res.status(204).end();
});

agentRoutes.post('/orders/:id/reject', async (req, res) => {
  const customerId = await transaction(async (db) => {
    const order = await lockOffer(db, req.params.id, req.user.id);
    await db.query(
      `INSERT INTO order_rejections (order_id, agent_id) VALUES ($1, $2)
       ON CONFLICT (order_id, agent_id) DO UPDATE SET missed = FALSE`,
      [order.id, req.user.id],
    );
    // An order that is already open to everyone stays open.
    if (order.offered_to) await offerToNearest(db, order.id);
    return order.customer_id;
  });
  notifyChange(customerId);
  res.status(204).end();
});

async function lockMyDelivery(db, orderId, agentId, status, message) {
  const order = await lockOrder(db, orderId);
  if (order.agent_id !== agentId) throw new HttpError(404, 'This is not your delivery. It may have been given to someone else.');
  if (order.status !== status) throw new HttpError(409, message);
  return order;
}

/** The agent is at the restaurant: the kitchen is told once, and the wait until pickup is counted. */
agentRoutes.post('/orders/:id/arrived', async (req, res) => {
  const order = await transaction(async (db) => {
    const found = await lockOrder(db, req.params.id);
    if (found.agent_id !== req.user.id) throw new HttpError(404, 'This is not your delivery. It may have been given to someone else.');
    if (!['confirmed', 'preparing', 'ready'].includes(found.status)) throw new HttpError(409, 'You can only say you are at the restaurant before picking up.');
    if (!found.agent_arrived_at) await db.query('UPDATE orders SET agent_arrived_at = now() WHERE id = $1', [found.id]);
    return found;
  });
  if (!order.agent_arrived_at) {
    for (const id of await kitchenPeople(order.restaurant_id)) notifyUser(id, { title: `${req.user.name} is here for order #${order.id}`, body: 'The delivery agent is waiting at the counter.', url: '/kitchen' });
  }
  notifyChange(order.customer_id);
  res.status(204).end();
});

/** The customer is told, and their saved address with this pin is flagged so they fix it for next time. */
agentRoutes.post('/orders/:id/wrong-pin', async (req, res) => {
  const order = await transaction(async (db) => {
    const found = await lockOrder(db, req.params.id);
    if (found.agent_id !== req.user.id) throw new HttpError(404, 'This is not your delivery. It may have been given to someone else.');
    if (found.status !== 'picked_up') throw new HttpError(409, 'You can say the pin is wrong once you are on the way to the customer.');
    if (found.pin_reported_at) throw new HttpError(409, 'You already told the customer.');
    await db.query('UPDATE orders SET pin_reported_at = now() WHERE id = $1', [found.id]);
    await db.query(
      'UPDATE addresses SET pin_reported_at = now() WHERE user_id = $1 AND line = $2 AND area = $3 AND lat = $4 AND lng = $5',
      [found.customer_id, found.address, found.area, found.lat, found.lng],
    );
    return found;
  });
  notifyUser(order.customer_id, {
    title: 'Your delivery agent could not find you',
    body: `${req.user.name} says the map pin for ${order.address} is in the wrong place. Call or chat with them, and move the pin in Account for next time.`,
    url: '/account',
  });
  notifyChange(order.customer_id);
  res.status(204).end();
});

const PICKUP_PROBLEMS = ['kept_waiting', 'poor_packing'];

/** How ready and well packed the order was, so the restaurant sees how agents find their counter. */
agentRoutes.post('/orders/:id/pickup-rating', async (req, res) => {
  const { rating, problems = [] } = req.body ?? {};
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new HttpError(400, 'Choose from 1 to 5 stars.');
  if (!Array.isArray(problems) || problems.some((p) => !PICKUP_PROBLEMS.includes(p))) throw new HttpError(400, 'Choose problems from the list.');
  if (problems.length && rating > 3) throw new HttpError(400, 'Problems go with 3 stars or fewer.');
  await transaction(async (db) => {
    const found = await lockOrder(db, req.params.id);
    if (found.agent_id !== req.user.id) throw new HttpError(404, 'This is not your delivery. It may have been given to someone else.');
    if (!['picked_up', 'delivered'].includes(found.status)) throw new HttpError(409, 'Rate the pickup once you have the food.');
    if (found.pickup_rating) throw new HttpError(409, 'You already rated this pickup.');
    await db.query('UPDATE orders SET pickup_rating = $1, pickup_problems = $2 WHERE id = $3', [rating, [...new Set(problems)], found.id]);
  });
  res.status(204).end();
});

agentRoutes.post('/orders/:id/pickup', async (req, res) => {
  const customerId = await transaction(async (db) => {
    const order = await lockMyDelivery(db, req.params.id, req.user.id, 'ready', 'The order is not ready for pickup.');
    await db.query("UPDATE orders SET status = 'picked_up' WHERE id = $1", [order.id]);
    await addEvent(db, order.id, 'picked_up', 'Your order is on the way');
    return order.customer_id;
  });
  notifyChange(customerId);
  res.status(204).end();
});

/** The customer would not take or pay for a cash order. It is cancelled, and counts towards losing cash on delivery. */
agentRoutes.post('/orders/:id/refused', async (req, res) => {
  const { customerId, refusals } = await transaction(async (db) => {
    const order = await lockMyDelivery(db, req.params.id, req.user.id, 'picked_up', 'Pick up the order first.');
    if (order.payment_method !== 'cod' || order.payment_status === 'paid') throw new HttpError(409, 'This order is paid, so ask an admin for help instead.');
    await cancelOrder(db, order.id, 'The order was refused at the door');
    const { rows: [user] } = await db.query('UPDATE users SET cod_refusals = cod_refusals + 1 WHERE id = $1 RETURNING cod_refusals', [order.customer_id]);
    return { customerId: order.customer_id, refusals: user.cod_refusals };
  });
  notifyChange(customerId);
  notifyUser(customerId, {
    title: 'Your order was refused at the door',
    body: refusals >= COD_REFUSAL_LIMIT ? 'Cash on delivery is now turned off for your account. Please pay online for your next orders.' : 'If another cash order is refused, cash on delivery will be turned off for your account.',
    url: `/orders/${req.params.id}`,
  });
  res.status(204).end();
});

/** How long an agent waits at the door for a customer who does not answer, before the order can be returned. */
const WAIT_MINUTES = 10;

agentRoutes.post('/orders/:id/not-answering', async (req, res) => {
  const customerId = await transaction(async (db) => {
    const order = await lockMyDelivery(db, req.params.id, req.user.id, 'picked_up', 'Pick up the order first.');
    if (order.waiting_since) throw new HttpError(409, 'You are already waiting for this customer.');
    await db.query('UPDATE orders SET waiting_since = now() WHERE id = $1', [order.id]);
    return order.customer_id;
  });
  notifyChange(customerId);
  notifyUser(customerId, {
    title: 'Your delivery agent is at your door',
    body: `They cannot reach you. Please answer within ${WAIT_MINUTES} minutes, or your order may be taken back.`,
    url: `/orders/${req.params.id}`,
  });
  res.status(204).end();
});

/** After the wait, the food goes back. A cash order counts as refused; a paid one is not refunded, as the food was brought. */
agentRoutes.post('/orders/:id/undelivered', async (req, res) => {
  const reason = 'The customer could not be reached at the door';
  const { customerId, paid } = await transaction(async (db) => {
    const order = await lockMyDelivery(db, req.params.id, req.user.id, 'picked_up', 'Pick up the order first.');
    const { rows: [{ waited }] } = await db.query('SELECT coalesce(waiting_since <= now() - make_interval(mins => $2), false) AS waited FROM orders WHERE id = $1', [order.id, WAIT_MINUTES]);
    if (!waited) throw new HttpError(409, `Wait ${WAIT_MINUTES} minutes for the customer after pressing Customer not answering.`);
    const paid = order.payment_status === 'paid';
    if (paid) {
      await db.query(
        "UPDATE orders SET status = 'cancelled', cancel_reason = $1, agent_lat = NULL, agent_lng = NULL, agent_seen_at = NULL WHERE id = $2",
        [reason, order.id],
      );
      await addEvent(db, order.id, 'cancelled', 'Order cancelled');
    } else {
      await cancelOrder(db, order.id, reason);
      await db.query('UPDATE users SET cod_refusals = cod_refusals + 1 WHERE id = $1', [order.customer_id]);
    }
    return { customerId: order.customer_id, paid };
  });
  notifyChange(customerId);
  notifyUser(customerId, {
    title: 'We could not deliver your order',
    body: paid ? 'Nobody answered at the door, so the food was taken back. Orders that cannot be delivered are not refunded.' : 'Nobody answered at the door, so the food was taken back. This counts as a refused cash order.',
    url: `/orders/${req.params.id}`,
  });
  res.status(204).end();
});

const doorPhotos = createLimiter(20, 60 * 60_000);
/** The photo an agent takes of food left at the door, which the customer and support see. A new one replaces the last. */
agentRoutes.post('/orders/:id/door-photo', readPhotoBody, async (req, res) => {
  const { rows: [order] } = await query("SELECT instructions, payment_status FROM orders WHERE id = $1 AND agent_id = $2 AND status = 'picked_up'", [req.params.id, req.user.id]);
  if (!order) throw new HttpError(404, 'This is not a delivery you are on the way with.');
  if (!order.instructions.includes('door') || order.payment_status !== 'paid') throw new HttpError(409, 'Only food left at the door needs a photo.');
  if (doorPhotos.isReached(req.user.id)) throw new HttpError(429, 'You have taken many photos. Please try again in an hour.');
  doorPhotos.add(req.user.id);
  const path = await savePhoto(req.body);
  await query("UPDATE orders SET door_photo = $1 WHERE id = $2 AND agent_id = $3 AND status = 'picked_up'", [path, req.params.id, req.user.id]);
  res.status(201).json({ path });
});

agentRoutes.post('/orders/:id/deliver', async (req, res) => {
  const code = text(req.body?.code);
  if (code && !/^\d{4}$/.test(code)) throw new HttpError(400, 'Enter the 4-digit code from the customer.');
  const locked = 'Too many wrong codes. Ask an admin to complete this delivery.';
  // Returned, not thrown, so a wrong attempt is saved instead of rolled back.
  const { problem, customerId, notes, sorry } = await transaction(async (db) => {
    const order = await lockMyDelivery(db, req.params.id, req.user.id, 'picked_up', 'Pick up the order first.');
    // A paid order the customer asked to have left at the door needs no code.
    const atDoor = !code && order.instructions.includes('door') && order.payment_status === 'paid';
    if (!code && !atDoor) throw new HttpError(400, 'Enter the 4-digit code from the customer.');
    if (atDoor && !order.door_photo) throw new HttpError(400, 'Take a photo of the food at the door first.');
    if (order.code_attempts >= MAX_CODE_ATTEMPTS && !atDoor) return { problem: locked };
    if (!atDoor && order.delivery_code !== code) {
      await db.query('UPDATE orders SET code_attempts = code_attempts + 1 WHERE id = $1', [order.id]);
      const left = MAX_CODE_ATTEMPTS - order.code_attempts - 1;
      return { problem: left ? `That code is wrong. ${left} ${left === 1 ? 'try' : 'tries'} left.` : locked, customerId: order.customer_id };
    }
    const { notes, sorry } = await completeDelivery(db, order.id);
    return { customerId: order.customer_id, notes, sorry };
  });
  notifyChange(customerId);
  if (sorry) notifyUser(customerId, sorry);
  notes?.forEach((note) => notifyUser(req.user.id, note));
  if (problem) throw new HttpError(409, problem);
  res.status(204).end();
});
