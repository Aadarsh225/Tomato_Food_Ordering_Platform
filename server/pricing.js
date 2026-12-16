import { HttpError } from './errors.js';
import { isId, text } from './input.js';

const DELIVERY_FEE = 35;
const FREE_DELIVERY_FROM = 499;
const TAX_PERCENT = 5;
const MAX_QUANTITY = 20;
const MAX_LINES = 30;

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
 * Dishes that cannot be ordered are listed in `unavailable` and left out of the totals.
 */
export async function priceCart(db, body) {
  const quantities = readItems(body?.items);
  if (!isId(body.restaurantId)) throw new HttpError(404, 'Restaurant not found.');
  const { rows: [restaurant] } = await db.query('SELECT id, name, is_open FROM restaurants WHERE id = $1', [body.restaurantId]);
  if (!restaurant) throw new HttpError(404, 'Restaurant not found.');

  const { rows } = await db.query(
    `SELECT id, name, price, is_veg FROM menu_items
     WHERE restaurant_id = $1 AND is_available AND id = ANY($2::int[]) ORDER BY id`,
    [restaurant.id, [...quantities.keys()]],
  );
  const lines = rows.map((item) => ({ ...item, quantity: quantities.get(item.id) }));
  const found = new Set(rows.map((item) => item.id));
  const unavailable = [...quantities.keys()].filter((id) => !found.has(id));

  const subtotal = lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
  const coupon = await applyCoupon(db, text(body.couponCode).toUpperCase(), subtotal);
  const delivery_fee = subtotal >= FREE_DELIVERY_FROM ? 0 : DELIVERY_FEE;
  const tax = Math.round(((subtotal - coupon.discount) * TAX_PERCENT) / 100);
  return {
    restaurant, lines, unavailable, subtotal, ...coupon, delivery_fee, tax,
    total: subtotal - coupon.discount + delivery_fee + tax,
  };
}
