import { Router } from 'express';
import { query } from './db.js';
import { HttpError } from './errors.js';
import { distanceKm, readPin } from './geo.js';
import { notifyChange, sendLocation } from './live.js';
import { ACTIVE } from './order-actions.js';
import { orderEta } from './schedule.js';
import { describeStep, findRoute } from './routing.js';

/**
 * Saves the road from the restaurant to the customer, once per order. Never throws: without a
 * route the map shows a straight line. Not awaited, so ordering never waits for another service.
 */
export async function planRoute(orderId) {
  try {
    const { rows: [o] } = await query(
      `SELECT o.customer_id, o.lat, o.lng, r.lat AS from_lat, r.lng AS from_lng FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
       WHERE o.id = $1 AND o.route IS NULL AND o.lat IS NOT NULL AND r.lat IS NOT NULL`,
      [orderId],
    );
    if (!o) return;
    const road = await findRoute({ lat: o.from_lat, lng: o.from_lng }, o);
    if (!road) return;
    await query('UPDATE orders SET route = $1 WHERE id = $2', [JSON.stringify(road.points), orderId]);
    notifyChange(o.customer_id);
  } catch (err) {
    console.error(`No road route for order ${orderId}:`, err.message);
  }
}

/** What a tracking map needs, or null once the order is finished or when a pin is missing. */
export async function trackingFor(orderId) {
  const { rows: [o] } = await query(
    `SELECT o.lat, o.lng, o.route, o.agent_lat, o.agent_lng, o.agent_seen_at, r.name, r.lat AS from_lat, r.lng AS from_lng
     FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
     WHERE o.id = $1 AND o.status = ANY($2) AND o.lat IS NOT NULL AND r.lat IS NOT NULL`,
    [orderId, ACTIVE],
  );
  return o ? {
    restaurant: { name: o.name, lat: o.from_lat, lng: o.from_lng },
    home: { lat: o.lat, lng: o.lng },
    route: o.route,
    agent: o.agent_lat === null ? null : { lat: o.agent_lat, lng: o.agent_lng, at: o.agent_seen_at },
  } : null;
}

/** Records where an agent is. Only works for their own unfinished delivery. */
export async function saveLocation(orderId, agentId, body) {
  const [lat, lng] = readPin(body, 'You are outside the cities Tomato delivers in, so your location was not shared.');
  // The order riding along as the next stop on the same trip is moved too.
  const { rows } = await query(
    `UPDATE orders SET agent_lat = $1, agent_lng = $2, agent_seen_at = now()
     WHERE (id = $3 OR trip_after = $3) AND agent_id = $4 AND status = ANY($5) RETURNING id, customer_id, agent_seen_at`,
    [lat, lng, orderId, agentId, ACTIVE],
  );
  if (!rows.some((o) => o.id === Number(orderId))) throw new HttpError(409, 'This delivery has ended, so your location is no longer shared.');
  for (const o of rows) sendLocation(o.customer_id, { orderId: o.id, lat, lng, at: o.agent_seen_at });
}

/** Turn-by-turn directions for an agent's own delivery: to the restaurant first, then to the customer. */
export async function directionsFor(orderId, agentId) {
  const { rows: [o] } = await query(
    `SELECT o.status, o.lat, o.lng, o.agent_lat, o.agent_lng, r.name, r.lat AS from_lat, r.lng AS from_lng, u.lat AS waiting_lat, u.lng AS waiting_lng
     FROM orders o JOIN restaurants r ON r.id = o.restaurant_id JOIN users u ON u.id = o.agent_id
     WHERE o.id = $1 AND o.agent_id = $2 AND o.status = ANY($3)`,
    [orderId, agentId, ACTIVE],
  );
  if (!o) throw new HttpError(404, 'This is not your delivery. It may have been given to someone else.');
  const restaurant = { lat: o.from_lat, lng: o.from_lng };
  const pickedUp = o.status === 'picked_up';
  const to = pickedUp ? { lat: o.lat, lng: o.lng } : restaurant;
  if (to.lat === null || restaurant.lat === null) throw new HttpError(409, 'This order has no map pin, so there are no directions. Use the address instead.');
  // The last shared position, or else the best guess at where the agent is.
  const waiting = pickedUp ? restaurant : { lat: o.waiting_lat, lng: o.waiting_lng };
  const from = o.agent_lat === null ? waiting : { lat: o.agent_lat, lng: o.agent_lng };
  if (from.lat === null) throw new HttpError(409, 'Share your live location to see directions.');

  let road = null;
  try { road = await findRoute(from, to); } catch (err) { console.error(`No directions for order ${orderId}:`, err.message); }
  if (!road?.steps.length) throw new HttpError(503, 'Directions are not available right now. You can still use Google Maps.');
  const arrival = pickedUp ? 'Arrive at the delivery address' : `Arrive at ${o.name}`;
  return { points: road.points, steps: road.steps.map((step) => ({ text: describeStep(step, arrival), at: step.at })) };
}

// How close to the door the shared map stops showing the road and the agent, so the link does not give away the exact address.
const HIDDEN_KM = 0.25;
const round = (n) => Math.round(n * 1000) / 1000;

/** Following an order from a shared link: no names, phone numbers or address, and only while it is on its way. */
export const sharedTrackingRoutes = Router();
sharedTrackingRoutes.get('/:token', async (req, res) => {
  const { rows: [o] } = await query(
    `SELECT o.id, o.status, o.created_at, o.ready_by, o.scheduled_for, o.distance_km, r.name AS restaurant_name, ${orderEta('o')} AS eta_minutes
     FROM orders o JOIN restaurants r ON r.id = o.restaurant_id WHERE o.share_token = $1`,
    [String(req.params.token)],
  );
  if (!o || !ACTIVE.includes(o.status)) {
    throw new HttpError(410, o?.status === 'delivered' ? 'This order has been delivered, so the tracking link has ended.' : 'This tracking link has ended.');
  }
  const { rows: events } = await query('SELECT status, created_at FROM order_events WHERE order_id = $1 ORDER BY id', [o.id]);
  const tracking = await trackingFor(o.id);
  let almostThere = false;
  if (tracking) {
    const door = tracking.home;
    tracking.home = { lat: round(door.lat), lng: round(door.lng) };
    tracking.route = tracking.route?.filter(([lat, lng]) => distanceKm({ lat, lng }, door) > HIDDEN_KM) ?? null;
    if (tracking.route?.length < 2) tracking.route = null;
    if (tracking.agent && distanceKm(tracking.agent, door) <= HIDDEN_KM) { tracking.agent = null; almostThere = true; }
  }
  const { id, ...order } = o;
  res.json({ ...order, events, tracking, almost_there: almostThere });
});
