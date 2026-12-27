import { HttpError } from './errors.js';

export const STAMP_TEXT = 'Stamp card reward';

/**
 * A customer's stamp card at a restaurant, or null when it has none: one stamp for every order that was not cancelled,
 * and every `every`th order gets `reward` rupees off. Orders still on their way count, so two at once cannot both take the reward.
 */
export async function stampsFor(db, restaurantId, customerId) {
  const { rows: [card] } = await db.query(
    `SELECT r.stamp_every AS every, r.stamp_reward AS reward,
       (SELECT count(*)::int FROM orders o WHERE o.restaurant_id = r.id AND o.customer_id = $2 AND o.status NOT IN ('cancelled', 'awaiting_payment')) AS orders
     FROM restaurants r WHERE r.id = $1 AND r.stamp_every IS NOT NULL`,
    [restaurantId, customerId],
  );
  if (!card) return null;
  const have = card.orders % card.every;
  return { every: card.every, reward: card.reward, have, due: have === card.every - 1 };
}

/** Reads the owner's stamp card: { every, reward }, or { every: null } for none. */
export function readStampCard(body) {
  if (body?.every === null) return [null, null];
  const { every, reward } = body ?? {};
  if (!Number.isInteger(every) || every < 3 || every > 10) throw new HttpError(400, 'Give the reward on every 3rd to 10th order.');
  if (!Number.isInteger(reward) || reward < 20 || reward > 500) throw new HttpError(400, 'The reward must be ₹20 to ₹500 off.');
  return [every, reward];
}
