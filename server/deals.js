import { HttpError } from './errors.js';
import { isId, readInt } from './input.js';

/** SQL for restaurant `r`'s deal as JSON, or null. A free dish that is not on the menu now is no deal. */
export const DEAL = `(SELECT json_build_object('kind', r.deal_kind, 'amount', r.deal_amount, 'max', r.deal_max, 'min', r.deal_min, 'dish_id', r.deal_dish_id, 'dish', d.name,
    'text', CASE r.deal_kind WHEN 'percent' THEN r.deal_amount || '% off up to ₹' || r.deal_max WHEN 'flat' THEN 'Flat ₹' || r.deal_amount || ' off' ELSE 'Free ' || d.name END
      || CASE WHEN r.deal_min > 0 THEN ' above ₹' || r.deal_min ELSE '' END)
  FROM (SELECT 1) one LEFT JOIN menu_items d ON d.id = r.deal_dish_id AND d.is_available
  WHERE r.deal_kind IS NOT NULL AND (r.deal_kind <> 'free_dish' OR d.id IS NOT NULL)) AS deal`;

/** The columns to save for a deal from the kitchen's form. No kind removes the deal. */
export async function readDeal(db, body, restaurantId) {
  const kind = body?.kind || null;
  if (kind === null) return [null, null, null, 0, null];
  if (kind === 'percent') {
    return [kind, readInt(body.amount, 'The percentage', 5, 60), readInt(body.max, 'The most taken off', 20, 500), readInt(body.min ?? 0, 'The minimum order', 0, 2000), null];
  }
  if (kind === 'flat') {
    const amount = readInt(body.amount, 'The amount off', 10, 300);
    return [kind, amount, null, readInt(body.min, 'The minimum order', amount * 2, 2000), null];
  }
  if (kind === 'free_dish') {
    const { rows: [dish] } = isId(body.dishId) ? await db.query('SELECT id FROM menu_items WHERE id = $1 AND restaurant_id = $2', [body.dishId, restaurantId]) : { rows: [] };
    if (!dish) throw new HttpError(400, 'Choose a dish from your menu.');
    return [kind, null, null, readInt(body.min, 'The minimum order', 99, 2000), dish.id];
  }
  throw new HttpError(400, 'Choose a kind of deal.');
}

/**
 * What a deal takes off. A free dish has to be in the cart, and is one of it at its plain price;
 * the rest of the food has to reach the minimum on its own.
 */
export function dealDiscount(deal, lines, subtotal, dishes) {
  if (!deal) return 0;
  if (deal.kind === 'percent') return subtotal >= deal.min ? Math.min(Math.floor((subtotal * deal.amount) / 100), deal.max) : 0;
  if (deal.kind === 'flat') return subtotal >= deal.min ? Math.min(deal.amount, subtotal) : 0;
  const prices = lines.filter((line) => line.id === deal.dish_id).map((line) => line.price);
  if (!prices.length) return 0;
  const dish = dishes.get(deal.dish_id);
  const free = Math.min(...prices, dish.sizes[0]?.price ?? dish.price);
  return subtotal - free >= deal.min ? free : 0;
}
