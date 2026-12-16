import { query } from './db.js';
import { HttpError } from './errors.js';
import { readPin } from './geo.js';
import { notifyChange, sendLocation } from './live.js';
import { ACTIVE } from './order-actions.js';

const ROUTING_URL = 'https://router.project-osrm.org';
const round = (n, places) => Number(n.toFixed(places));

/** Asks the routing service for the road between two pins. */
async function fetchRoute(base, from, to) {
  // About 10 metres of precision: enough to find the road, without sending the exact building.
  const pair = ({ lat, lng }) => `${round(lng, 4)},${round(lat, 4)}`;
  const res = await fetch(`${base}/route/v1/driving/${pair(from)};${pair(to)}?overview=full&geometries=geojson`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`status ${res.status}`);
  const route = (await res.json()).routes?.[0];
  const points = route?.geometry?.coordinates?.map(([lng, lat]) => [round(lat, 5), round(lng, 5)]);
  if (!points || points.length < 2 || !points.flat().every(Number.isFinite)) throw new Error('no usable route');
  return points;
}

/**
 * Saves the road from the restaurant to the customer, once per order. Never throws: without a
 * route the map shows a straight line. Not awaited, so ordering never waits for another service.
 */
export async function planRoute(orderId) {
  // An empty ROUTING_URL turns this off, and no pins leave the server.
  const base = process.env.ROUTING_URL ?? ROUTING_URL;
  if (!base) return;
  try {
    const { rows: [o] } = await query(
      `SELECT o.customer_id, o.lat, o.lng, r.lat AS from_lat, r.lng AS from_lng FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
       WHERE o.id = $1 AND o.route IS NULL AND o.lat IS NOT NULL AND r.lat IS NOT NULL`,
      [orderId],
    );
    if (!o) return;
    const points = await fetchRoute(base, { lat: o.from_lat, lng: o.from_lng }, o);
    await query('UPDATE orders SET route = $1 WHERE id = $2', [JSON.stringify(points), orderId]);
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
  const [lat, lng] = readPin(body, 'You are outside Bhubaneswar, so your location was not shared.');
  const { rows: [order] } = await query(
    `UPDATE orders SET agent_lat = $1, agent_lng = $2, agent_seen_at = now()
     WHERE id = $3 AND agent_id = $4 AND status = ANY($5) RETURNING customer_id, agent_seen_at`,
    [lat, lng, orderId, agentId, ACTIVE],
  );
  if (!order) throw new HttpError(409, 'This delivery has ended, so your location is no longer shared.');
  sendLocation(order.customer_id, { orderId: Number(orderId), lat, lng, at: order.agent_seen_at });
}
