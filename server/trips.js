import { CASH_LIMIT, cashInHand } from './cash.js';
import { distanceKm } from './geo.js';
import { ACTIVE } from './order-actions.js';
import { agentEarning } from './pricing.js';
import { vehicleFits } from './schedule.js';

/** A second order is offered only this soon after the first was picked up, while the agent is still near the restaurant. */
export const TRIP_MINUTES = 10;
/** How much longer the second customer's food rides because of the stop before them. */
export const TRIP_MAX_DETOUR_KM = 2;

/**
 * Ready orders the agent `agentId` could take along on the trip they just started: from the same restaurant, with the
 * first stop on the way to them. The best fit comes first. Empty unless they carry exactly one order, just picked up.
 */
export async function tripCandidates(db, agentId) {
  const { rows: mine } = await db.query(
    `SELECT o.id, o.restaurant_id, o.lat, o.lng, o.trip_after, r.lat AS r_lat, r.lng AS r_lng,
       o.status = 'picked_up' AND (SELECT max(e.created_at) FROM order_events e WHERE e.order_id = o.id AND e.status = 'picked_up') > now() - make_interval(mins => $3) AS just_left
     FROM orders o JOIN restaurants r ON r.id = o.restaurant_id WHERE o.agent_id = $1 AND o.status = ANY($2)`,
    [agentId, ACTIVE, TRIP_MINUTES],
  );
  const [first] = mine;
  if (mine.length !== 1 || !first.just_left || first.trip_after || first.lat === null) return [];
  const { rows } = await db.query(
    `SELECT o.id, o.area, o.lat, o.lng, o.distance_km, o.tip, o.agent_bonus, o.total, o.payment_method, o.customer_id
     FROM orders o JOIN users u ON u.id = $1
     WHERE o.restaurant_id = $2 AND o.status = 'ready' AND o.agent_id IS NULL AND NOT o.pickup AND o.lat IS NOT NULL
       AND (o.offered_to IS NULL OR o.offered_to = $1)
       AND NOT EXISTS (SELECT 1 FROM order_rejections j WHERE j.order_id = o.id AND j.agent_id = $1 AND NOT j.missed)
       AND (o.payment_method <> 'cod' OR ${cashInHand('$1::int')} < $3) AND ${vehicleFits('u', 'o')}`,
    [agentId, first.restaurant_id, CASH_LIMIT],
  );
  const restaurant = { lat: first.r_lat, lng: first.r_lng };
  return rows
    .map((o) => ({ ...o, detour_km: distanceKm(restaurant, first) + distanceKm(first, o) - distanceKm(restaurant, o), first_id: first.id }))
    .filter((o) => o.detour_km <= TRIP_MAX_DETOUR_KM)
    .sort((a, b) => a.detour_km - b.detour_km);
}

/** The best second order for the agent's trip, as shown to them, or null. */
export async function tripOffer(db, agentId) {
  const [o] = await tripCandidates(db, agentId);
  return o ? { id: o.id, area: o.area, total: o.total, payment_method: o.payment_method, earning: agentEarning(o.distance_km) + o.tip + o.agent_bonus, detour_km: Math.round(o.detour_km * 10) / 10 } : null;
}
