import { HttpError } from './errors.js';
import { DEAL, dealDiscount } from './deals.js';
import { cityName, cityOf, distanceKm } from './geo.js';
import { isId, readInt, text } from './input.js';
import { MENU_COLUMNS, PARTS_READY, SERVED_NOW } from './menu.js';
import { ETA, HOURS, LARGE_NOTICE, OPEN_NOW, PAUSED_UNTIL, isLateNight, openSlots, rideMinutes } from './schedule.js';
import { STAMP_TEXT, stampsFor } from './stamps.js';
import { walletBalance } from './wallet.js';

// For trips up to NEARBY_KM. Each further kilometre, or part of one, adds PER_KM to both.
const DELIVERY_FEE = 35;
const AGENT_EARNING = 40;
const NEARBY_KM = 3;
const PER_KM = 6;
const FREE_DELIVERY_FROM = 499;
const TAX_PERCENT = 5;
/** Tomato's share of a restaurant's food sales. */
export const COMMISSION_PERCENT = 20;
const MAX_QUANTITY = 20;
/** An order this big, in food or in dishes, must be booked ahead. */
export const LARGE_ORDER_FROM = 3000;
export const LARGE_ORDER_ITEMS = 15;
const LARGE_ORDER_TEXT = `Orders of ₹${LARGE_ORDER_FROM.toLocaleString('en-IN')} or more, or ${LARGE_ORDER_ITEMS} dishes or more, need 2 hours' notice so the kitchen can prepare. Choose a time.`;
const MAX_LINES = 30;
export const MAX_TIP = 500;
const PLATFORM_FEE = 5;
const SMALL_ORDER_BELOW = 149;
const SMALL_ORDER_FEE = 20;
const RAIN_FEE = 20;
// From .env, so it can be turned off with 0. The tests do, so their totals do not depend on the hour.
const lateNightFee = () => Number(process.env.LATE_NIGHT_FEE ?? 15);
/** What a Tomato Gold member pays and gets. The discount is on food, after any coupon. */
export const GOLD = { price: 149, days: 90, free_delivery_from: 199, percent: 10, max_discount: 75 };

/** Nothing extra when the distance is unknown, as with addresses saved before map pins existed. */
const distanceCharge = (km) => Math.ceil(Math.max(0, (km ?? 0) - NEARBY_KM)) * PER_KM;
export const deliveryFee = (km) => DELIVERY_FEE + distanceCharge(km);
export const agentEarning = (km) => AGENT_EARNING + distanceCharge(km);

const isOption = (value) => typeof value === 'string' && value.length > 0 && value.length <= 40;
export const MAX_DISH_NOTE = 80;
export const SPICES = ['Mild', 'Medium', 'Hot'];

/** The ordered dishes with their choices. The same dish can appear again with other choices. */
export function readItems(items) {
  if (!Array.isArray(items) || !items.length) throw new HttpError(400, 'Your cart is empty.');
  if (items.length > MAX_LINES) throw new HttpError(400, `An order can have up to ${MAX_LINES} different dishes.`);
  const seen = new Set();
  return items.map((item) => {
    const { id, size = null, addons = [], quantity, note = null, spice = null } = item ?? {};
    const valid = isId(id) && (size === null || isOption(size)) && Array.isArray(addons) && addons.length <= 10
      && addons.every(isOption) && new Set(addons).size === addons.length && (spice === null || SPICES.includes(spice));
    const key = valid && JSON.stringify([Number(id), size, [...addons].sort(), spice]);
    if (!valid || seen.has(key)) throw new HttpError(400, 'Your cart has an invalid dish.');
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) throw new HttpError(400, `Choose a quantity from 1 to ${MAX_QUANTITY}.`);
    if (note !== null && typeof note !== 'string') throw new HttpError(400, 'Your cart has an invalid dish.');
    const text = note?.replace(/\s+/g, ' ').trim() || null;
    if (text?.length > MAX_DISH_NOTE) throw new HttpError(400, `A note for the kitchen can be up to ${MAX_DISH_NOTE} letters.`);
    seen.add(key);
    return { id: Number(id), size, addons, quantity, note: text, spice };
  });
}

/** An ordered dish at its current price, or null when the dish or a choice is no longer offered. */
export function priceItem(dish, { size, addons, note = null, spice = null }) {
  if (!dish || (spice && !dish.spice_levels)) return null;
  // A dish ordered without a size is the smallest one, which is the price the menu shows first.
  const chosen = size === null ? dish.sizes[0] : dish.sizes.find((s) => s.name === size);
  if (size !== null && !chosen) return null;
  const extras = addons.map((name) => dish.addons.find((a) => a.name === name));
  if (extras.includes(undefined)) return null;
  return {
    // A combo names its dishes, so the bill, the kitchen and the invoice all show what is in it.
    id: dish.id, name: dish.combo_of ? `${dish.name} (${dish.combo_parts})` : dish.name, is_veg: dish.is_veg, is_egg: dish.is_egg, size: chosen?.name ?? null, addons, note, spice,
    price: (chosen?.price ?? dish.price) + extras.reduce((sum, a) => sum + a.price, 0),
  };
}

/** A restaurant's available dishes by ID. */
export async function availableDishes(db, restaurantId, ids) {
  const { rows } = await db.query(
    `SELECT ${MENU_COLUMNS} FROM menu_items WHERE restaurant_id = $1 AND is_available AND ${SERVED_NOW} AND ${PARTS_READY} AND id = ANY($2::int[])`,
    [restaurantId, ids],
  );
  return new Map(rows.map((dish) => [dish.id, dish]));
}

async function applyCoupon(db, code, subtotal, restaurantId) {
  if (!code) return { coupon_code: null, discount: 0, coupon_error: null };
  const { rows: [coupon] } = await db.query(
    'SELECT c.*, r.name AS restaurant_name FROM coupons c LEFT JOIN restaurants r ON r.id = c.restaurant_id WHERE c.code = $1 AND c.is_active', [code],
  );
  const rejected = (coupon_error) => ({ coupon_code: null, discount: 0, coupon_error });
  if (!coupon) return rejected(`Coupon ${code.slice(0, 30)} is not valid.`);
  if (coupon.restaurant_id && coupon.restaurant_id !== restaurantId) return rejected(`${coupon.code} works only at ${coupon.restaurant_name}.`);
  if (subtotal < coupon.min_order) return rejected(`Add ₹${coupon.min_order - subtotal} more to use ${coupon.code}.`);
  const discount = Math.min(Math.floor((subtotal * coupon.percent_off) / 100), coupon.max_discount);
  return { coupon_code: coupon.code, discount, coupon_error: null };
}

/**
 * Works out a bill from current menu prices; nothing the browser says about price is used.
 * `address` sets the delivery distance; without its pin, the fee for a nearby trip is used.
 * Each line's `index` is its position in `body.items`. Positions that cannot be ordered are in
 * `unavailable` and left out of the totals. The tip and fees are not taxed or discounted.
 * `total` is what is left to pay after the wallet. Gold and the wallet need `customerId`.
 */
export async function priceCart(db, body, address, customerId = null) {
  const items = readItems(body?.items);
  // Takeaway: no address, delivery fee, tip or fees that go to an agent.
  const pickup = body.pickup === true;
  if (pickup) address = null;
  const tip = pickup ? 0 : readInt(body.tip ?? 0, 'The tip', 0, MAX_TIP);
  if (!isId(body.restaurantId)) throw new HttpError(404, 'Restaurant not found.');
  const { rows: [found] } = await db.query(
    `SELECT r.id, r.name, ${OPEN_NOW} AS is_open, r.is_open AS taking_orders, ${ETA}, ${PAUSED_UNTIL}, ${HOURS}, r.packaging_fee, r.delivery_km, r.lat, r.lng, r.min_order, ${DEAL}
     FROM restaurants r WHERE r.id = $1`,
    [body.restaurantId],
  );
  if (!found) throw new HttpError(404, 'Restaurant not found.');
  const { lat, lng, packaging_fee, delivery_km, deal, ...restaurant } = found;
  const km = distanceKm(address, { lat, lng });
  // Rounded first, so the fee always agrees with the distance shown.
  const distance_km = km === null ? null : Math.round(km * 10) / 10;
  // This customer's own time: the kitchen's, plus the ride to their door. It is what the on-time promise holds to.
  restaurant.eta_minutes = restaurant.kitchen_minutes + (pickup ? 0 : rideMinutes(distance_km));
  // The times this customer can book, from the same time the order is checked against, so the two always agree.
  restaurant.slots = openSlots(restaurant);
  const [from, to] = [cityOf({ lat, lng }), cityOf(address)];
  restaurant.city = from;
  if (from && to && from !== to) {
    throw new HttpError(409, `${restaurant.name} is in ${cityName(from)}, and this address is in ${cityName(to)}. Choose a restaurant in ${cityName(to)}.`);
  }
  if (distance_km > delivery_km) {
    throw new HttpError(409, `${restaurant.name} delivers up to ${delivery_km} km, and this address is ${distance_km} km away. Choose a closer address or another restaurant.`);
  }

  const dishes = await availableDishes(db, restaurant.id, items.map((item) => item.id));
  const lines = [];
  const unavailable = [];
  // Dishes with too little of today's stock left for the whole cart, and how many are left.
  const only_left = {};
  const wanted = new Map();
  for (const item of items) wanted.set(item.id, (wanted.get(item.id) ?? 0) + item.quantity);
  items.forEach((item, index) => {
    const dish = dishes.get(item.id);
    const line = priceItem(dish, item);
    if (line && (dish.stock_left === null || wanted.get(item.id) <= dish.stock_left)) lines.push({ ...line, tags: dish.tags, index, quantity: item.quantity });
    else {
      unavailable.push(index);
      if (line) only_left[index] = Math.max(dish.stock_left, 0);
    }
  });

  const subtotal = lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
  const large = subtotal >= LARGE_ORDER_FROM || lines.reduce((count, line) => count + line.quantity, 0) >= LARGE_ORDER_ITEMS;
  if (large) restaurant.slots = openSlots(restaurant, Date.now(), LARGE_NOTICE);
  // The restaurant's deal and stamp card come first; a coupon and Gold work on what is left. Both are paid by the restaurant.
  const deal_off = dealDiscount(deal, lines, subtotal, dishes);
  const stamps = customerId ? await stampsFor(db, restaurant.id, customerId) : null;
  const stamp_discount = stamps?.due ? Math.min(stamps.reward, subtotal - deal_off) : 0;
  const deal_discount = deal_off + stamp_discount;
  const coupon = await applyCoupon(db, text(body.couponCode).toUpperCase(), subtotal - deal_discount, restaurant.id);
  const { rows: [member] } = await db.query('SELECT 1 FROM users WHERE id = $1 AND gold_until > now()', [customerId]);
  const usualFee = pickup || subtotal >= FREE_DELIVERY_FROM ? 0 : deliveryFee(distance_km);
  const goldDiscount = Math.min(Math.floor(((subtotal - deal_discount - coupon.discount) * GOLD.percent) / 100), GOLD.max_discount);
  const goldSaving = goldDiscount + (subtotal >= GOLD.free_delivery_from ? usualFee : 0);
  const gold_discount = member ? goldDiscount : 0;
  const delivery_fee = member && subtotal >= GOLD.free_delivery_from ? 0 : usualFee;
  const food = subtotal - deal_discount - coupon.discount - gold_discount;
  const tax = Math.round((food * TAX_PERCENT) / 100);
  // Fees for bad weather and late hours are for deliveries now, not booked ones.
  const deliversNow = !body.scheduledFor && !pickup;
  const { rows: [settings] } = await db.query('SELECT rain_fee_on FROM settings');
  const forAgent = [
    deliversNow && isLateNight() && lateNightFee() > 0 && { name: 'Late night fee', amount: lateNightFee() },
    deliversNow && settings.rain_fee_on && { name: 'Rain fee', amount: RAIN_FEE },
  ].filter(Boolean);
  const fees = [
    packaging_fee > 0 && { name: 'Packaging', amount: packaging_fee },
    { name: 'Platform fee', amount: PLATFORM_FEE },
    subtotal < SMALL_ORDER_BELOW && { name: `Small order fee, under ₹${SMALL_ORDER_BELOW}`, amount: SMALL_ORDER_FEE },
    ...forAgent,
  ].filter(Boolean);
  const sum = (list) => list.reduce((total, fee) => total + fee.amount, 0);
  const full = food + delivery_fee + tax + tip + sum(fees);
  const wallet_balance = customerId ? await walletBalance(db, customerId) : 0;
  const wallet_used = body.useWallet === true ? Math.min(wallet_balance, full) : 0;
  return {
    // How much more food a delivery order needs to reach the restaurant's minimum; 0 when it does.
    min_order_short: !pickup && restaurant.min_order ? Math.max(0, restaurant.min_order - subtotal) : 0,
    pickup, large_order: large ? LARGE_ORDER_TEXT : null, restaurant, lines, unavailable, only_left, subtotal, deal, deal_discount, deal_text: [deal_off && deal.text, stamp_discount && STAMP_TEXT].filter(Boolean).join(' + ') || null, stamps, stamp_discount, ...coupon, gold_discount, distance_km, delivery_fee, tax, tip, fees, agent_bonus: sum(forAgent),
    gold_saved: member ? goldSaving : 0, gold_could_save: member ? 0 : goldSaving, wallet_balance, wallet_used, total: full - wallet_used,
  };
}
