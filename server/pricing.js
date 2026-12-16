import { HttpError } from './errors.js';
import { distanceKm } from './geo.js';
import { isId, text } from './input.js';

// For trips up to NEARBY_KM. Each further kilometre, or part of one, adds PER_KM to both.
const DELIVERY_FEE = 35;
const AGENT_EARNING = 40;
const NEARBY_KM = 3;
const PER_KM = 6;
const FREE_DELIVERY_FROM = 499;
const TAX_PERCENT = 5;
const MAX_QUANTITY = 20;
const MAX_LINES = 30;

/** Nothing extra when the distance is unknown, as with addresses saved before map pins existed. */
const distanceCharge = (km) => Math.ceil(Math.max(0, (km ?? 0) - NEARBY_KM)) * PER_KM;
export const deliveryFee = (km) => DELIVERY_FEE + distanceCharge(km);
export const agentEarning = (km) => AGENT_EARNING + distanceCharge(km);

function readItems(items) {
  if (!Array.isArray(items) || !items.length) throw new HttpError(400, 'Your cart is empty.');
  if (items.length > MAX_LINES) throw new HttpError(400, `An order can have up to ${MAX_LINES} different dishes.`);
  const quantities = new Map();
  for (const item of items) {
    if (!isId(item?.id) || quantities.has(Number(item.id))) throw new HttpError(400, 'Your cart has an invalid dish.');
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > MAX_QUANTITY) {
      throw new HttpError(400, `Choose a quantity from 1 to ${MAX_QUANTITY}.`);
    }
    quantities.set(Number(item.id), item.quantity);
  }
  return quantities;
}

async function applyCoupon(db, code, subtotal) {
  if (!code) return { coupon_code: null, discount: 0, coupon_error: null };
  const { rows: [coupon] } = await db.query('SELECT * FROM coupons WHERE code = $1 AND is_active', [code]);
  const rejected = (coupon_error) => ({ coupon_code: null, discount: 0, coupon_error });
  if (!coupon) return rejected(`Coupon ${code.slice(0, 30)} is not valid.`);
  if (subtotal < coupon.min_order) return rejected(`Add ₹${coupon.min_order - subtotal} more to use ${coupon.code}.`);
  const discount = Math.min(Math.floor((subtotal * coupon.percent_off) / 100), coupon.max_discount);
  return { coupon_code: coupon.code, discount, coupon_error: null };
}

/**
 * Works out a bill from current menu prices; nothing the browser says about price is used.
 * `address` sets the delivery distance; without its pin, the fee for a nearby trip is used.
 * Dishes that cannot be ordered are listed in `unavailable` and left out of the totals.
 */
export async function priceCart(db, body, address) {
  const quantities = readItems(body?.items);
  if (!isId(body.restaurantId)) throw new HttpError(404, 'Restaurant not found.');
  const { rows: [found] } = await db.query('SELECT id, name, is_open, lat, lng FROM restaurants WHERE id = $1', [body.restaurantId]);
  if (!found) throw new HttpError(404, 'Restaurant not found.');
  const { lat, lng, ...restaurant } = found;
  const km = distanceKm(address, { lat, lng });
  // Rounded first, so the fee always agrees with the distance shown.
  const distance_km = km === null ? null : Math.round(km * 10) / 10;

  const { rows } = await db.query(
    `SELECT id, name, price, is_veg FROM menu_items
     WHERE restaurant_id = $1 AND is_available AND id = ANY($2::int[]) ORDER BY id`,
    [restaurant.id, [...quantities.keys()]],
  );
  const lines = rows.map((item) => ({ ...item, quantity: quantities.get(item.id) }));
  const onMenu = new Set(rows.map((item) => item.id));
  const unavailable = [...quantities.keys()].filter((id) => !onMenu.has(id));

  const subtotal = lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
  const coupon = await applyCoupon(db, text(body.couponCode).toUpperCase(), subtotal);
  const delivery_fee = subtotal >= FREE_DELIVERY_FROM ? 0 : deliveryFee(distance_km);
  const tax = Math.round(((subtotal - coupon.discount) * TAX_PERCENT) / 100);
  return {
    restaurant, lines, unavailable, subtotal, ...coupon, distance_km, delivery_fee, tax,
    total: subtotal - coupon.discount + delivery_fee + tax,
  };
}
