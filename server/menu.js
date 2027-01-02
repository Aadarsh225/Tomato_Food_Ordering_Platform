import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { query, transaction } from './db.js';
import { HttpError } from './errors.js';
import { isId, readInt, readText } from './input.js';
import { createLimiter } from './limiter.js';

// Menu changes shared by admins and restaurants. A restaurant passes its own ID as `onlyIn`,
// so it can never reach another restaurant's dishes.

export const uploadDir = process.env.UPLOAD_DIR || fileURLToPath(new URL('./uploads', import.meta.url));

export const isPhoto = (value) => typeof value === 'string' && /^\/(images|uploads)\/[\w-]+\.(jpg|png|webp)$/.test(value);

/** The file type by its first bytes; the name and type sent by the browser are not trusted. */
export function imageType(bytes) {
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'jpg';
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

export const readPhotoBody = express.raw({ type: 'image/*', limit: '5mb' });

/** Saves an uploaded photo under a name nobody can guess, and returns its path. */
export async function savePhoto(body) {
  const type = Buffer.isBuffer(body) ? imageType(body) : null;
  if (!type) throw new HttpError(400, 'Choose a JPG, PNG or WebP photo.');
  const name = `${randomBytes(12).toString('hex')}.${type}`;
  await mkdir(uploadDir, { recursive: true });
  await writeFile(`${uploadDir}/${name}`, body);
  return `/uploads/${name}`;
}

/** Route handlers that save an uploaded photo and answer with its path. */
export const receivePhoto = [readPhotoBody, async (req, res) => res.status(201).json({ path: await savePhoto(req.body) })];

const photosSent = createLimiter(20, 60 * 60_000);
/** The same for customers, with a limit so they cannot fill the disk. */
export const receiveCustomerPhoto = [(req, res, next) => {
  if (photosSent.isReached(req.user.id)) throw new HttpError(429, 'You have added many photos. Please try again in an hour.');
  photosSent.add(req.user.id);
  next();
}, ...receivePhoto];

const MAX_PHOTOS = 3;
/** The uploaded photos a customer attached. */
export function readPhotos(photos = []) {
  if (!Array.isArray(photos) || photos.length > MAX_PHOTOS || !photos.every((p) => isPhoto(p) && p.startsWith('/uploads/'))) throw new HttpError(400, `Add up to ${MAX_PHOTOS} photos.`);
  return photos;
}

export const flag = (value, label) => {
  if (typeof value !== 'boolean') throw new HttpError(400, `Choose yes or no for ${label}.`);
  return value;
};

/** Locks a restaurant so its pure-veg setting and menu cannot disagree after simultaneous edits. */
export async function lockRestaurant(db, id) {
  const { rows } = await db.query('SELECT id, name, pure_veg FROM restaurants WHERE id = $1 FOR UPDATE', [id]);
  if (!rows[0]) throw new HttpError(404, 'Restaurant not found.');
  return rows[0];
}

/** Whether a dish is served at this time of day. Orders booked for later are checked against now too, as the cart is. */
export const SERVED_NOW = "open_at(served_from, served_until, (now() AT TIME ZONE 'Asia/Kolkata')::time)";
/** What is left of a dish's daily stock: its count less what was ordered today, India time, in orders not cancelled. */
export const STOCK_LEFT = `CASE WHEN daily_stock IS NOT NULL THEN daily_stock - (SELECT coalesce(sum(i.quantity), 0) FROM order_items i JOIN orders o ON o.id = i.order_id
  WHERE i.menu_item_id = menu_items.id AND o.status <> 'cancelled' AND i.ran_out IS DISTINCT FROM 'removed'
    AND (o.created_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date)::int END`;
const isTime = (value) => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

// A combo is a dish made of 2 to 4 others (combo_of). These work out, for a query on `menu_items`, what follows from its dishes.
const PARTS = 'FROM menu_items p WHERE p.id = ANY(menu_items.combo_of)';
/** True unless it is a combo with a dish that is missing, switched off, not served now, or has a daily stock (combos leave stock alone). */
export const PARTS_READY = `(menu_items.combo_of IS NULL OR (SELECT count(*) ${PARTS} AND p.is_available AND p.daily_stock IS NULL
  AND open_at(p.served_from, p.served_until, (now() AT TIME ZONE 'Asia/Kolkata')::time)) = cardinality(menu_items.combo_of))`;
const COMBO_IS_VEG = `CASE WHEN combo_of IS NULL THEN is_veg ELSE NOT EXISTS (SELECT 1 ${PARTS} AND NOT p.is_veg) END`;
// A combo is an egg one when it has an egg dish and no meat or fish.
const COMBO_IS_EGG = `CASE WHEN combo_of IS NULL THEN is_egg ELSE EXISTS (SELECT 1 ${PARTS} AND p.is_egg) AND NOT EXISTS (SELECT 1 ${PARTS} AND NOT p.is_veg AND NOT p.is_egg) END`;
// A combo carries what any of its dishes contains, and spicy, so allergy warnings still work; it is healthy or Jain only if all of them are.
const COMBO_TAGS = `CASE WHEN combo_of IS NULL THEN tags ELSE array(SELECT DISTINCT t FROM menu_items p, unnest(p.tags) t WHERE p.id = ANY(menu_items.combo_of)
  AND (t NOT IN ('healthy', 'jain') OR NOT EXISTS (SELECT 1 ${PARTS} AND NOT t = ANY(p.tags))) ORDER BY t) END`;

/** The columns of a dish that its restaurant's menu shows. */
/** SQL: the dish restaurant `r` chose as today's special, in India time, or null. */
export const SPECIAL_ID = "CASE WHEN r.special_on = (now() AT TIME ZONE 'Asia/Kolkata')::date THEN r.special_item_id END";

export const MENU_COLUMNS = `id, category, name, description, price, image, ${COMBO_IS_VEG} AS is_veg, ${COMBO_IS_EGG} AS is_egg, is_bestseller, is_available,
  coalesce(sizes, '[]') AS sizes, coalesce(addons, '[]') AS addons, ${COMBO_TAGS} AS tags, calories, combo_of,
  (SELECT string_agg(p.name, ' + ' ORDER BY array_position(menu_items.combo_of, p.id)) ${PARTS}) AS combo_parts,
  (SELECT sum(p.price)::int ${PARTS}) AS combo_worth, ${PARTS_READY} AS parts_ready,
  to_char(served_from, 'HH24:MI') AS served_from, to_char(served_until, 'HH24:MI') AS served_until, ${SERVED_NOW} AS served_now,
  daily_stock, ${STOCK_LEFT} AS stock_left, spice_levels, back_at`;

/** Tags a restaurant can give a dish. The last three say what it contains. Jain (no onion, garlic or root vegetables) is for veg dishes only. */
export const DISH_TAGS = ['spicy', 'healthy', 'jain', 'nuts', 'dairy', 'gluten'];

function readTags(tags = []) {
  if (!Array.isArray(tags) || !tags.every((t) => DISH_TAGS.includes(t)) || new Set(tags).size !== tags.length) throw new HttpError(400, 'Choose the dish tags again.');
  return DISH_TAGS.filter((t) => tags.includes(t));
}

function readOptions(list, what, minPrice, max) {
  if (list === undefined) return [];
  if (!Array.isArray(list)) throw new HttpError(400, `Check the ${what}s and try again.`);
  if (list.length > max) throw new HttpError(400, `A dish can have up to ${max} ${what}s.`);
  const options = list.map((option) => ({
    name: readText(option?.name, `a name for each ${what}`, 1, 40),
    price: readInt(option?.price, `The price of each ${what}`, minPrice, 100_000),
  }));
  if (new Set(options.map((o) => o.name.toLowerCase())).size < options.length) throw new HttpError(400, `Give each ${what} a different name.`);
  return options;
}

function readServed({ served_from = '00:00', served_until = '00:00' }) {
  if (!isTime(served_from) || !isTime(served_until)) throw new HttpError(400, 'Enter the times this dish is served, or leave them the same for all day.');
  return [served_from, served_until];
}

export function readItem(body, restaurant) {
  const sizes = readOptions(body?.sizes, 'size', 1, 5).sort((a, b) => a.price - b.price);
  if (sizes.length === 1) throw new HttpError(400, 'Add at least two sizes, or none.');
  const image = body?.image || null;
  if (image && !isPhoto(image)) throw new HttpError(400, 'Choose the photo again.');
  if (restaurant.pure_veg && body.is_veg === false) throw new HttpError(400, 'This is a pure veg restaurant, so every dish must be veg.');
  const isEgg = body.is_egg === undefined ? false : flag(body.is_egg, 'egg');
  if (isEgg && body.is_veg) throw new HttpError(400, 'A dish with egg is not veg. Choose egg as its type.');
  if (Array.isArray(body.tags) && body.tags.includes('jain') && body.is_veg !== true) throw new HttpError(400, 'Only a veg dish can be Jain.');
  return [
    readText(body?.category, 'a category', 2, 40),
    readText(body.name, 'the dish name', 2, 80),
    readText(body.description, 'a description', 0, 200),
    sizes[0]?.price ?? readInt(body.price, 'The price', 1, 100_000),
    image,
    flag(body.is_veg, 'veg'),
    flag(body.is_bestseller, 'bestseller'),
    flag(body.is_available, 'available'),
    JSON.stringify(sizes),
    JSON.stringify(readOptions(body.addons, 'add-on', 0, 10)),
    readTags(body.tags),
    body.calories === null || body.calories === undefined ? null : readInt(body.calories, 'The calories', 10, 3000),
    ...readServed(body),
    body.daily_stock === null || body.daily_stock === undefined ? null : readInt(body.daily_stock, 'The daily stock', 1, 10_000),
    isEgg,
  ];
}

/** Whether customers choose how spicy. Kept apart from readItem, whose values the menu import also inserts. */
const saveSpice = (db, id, body) => db.query('UPDATE menu_items SET spice_levels = $1 WHERE id = $2', [body.spice_levels === undefined ? false : flag(body.spice_levels, 'spice'), id]);

const dishNotFound = () => new HttpError(404, 'Dish not found.');

/** A combo: 2 to 4 different dishes of the restaurant, at one price below what they cost on their own. */
export const addCombo = (restaurantId, body) => transaction(async (db) => {
  const restaurant = await lockRestaurant(db, restaurantId);
  const name = readText(body?.name, 'a name for the combo', 2, 80);
  const ids = body?.dishIds;
  if (!Array.isArray(ids) || ids.length < 2 || ids.length > 4 || !ids.every(isId) || new Set(ids).size !== ids.length) throw new HttpError(400, 'Choose 2 to 4 different dishes.');
  const price = readInt(body?.price, 'The combo price', 1, 100_000);
  const { rows: parts } = await db.query('SELECT id, name, price, image, is_veg, daily_stock, combo_of FROM menu_items WHERE restaurant_id = $1 AND id = ANY($2::int[])', [restaurant.id, ids]);
  if (parts.length !== ids.length || parts.some((p) => p.combo_of)) throw new HttpError(400, 'Choose dishes from your menu, not other combos.');
  const stocked = parts.find((p) => p.daily_stock !== null);
  if (stocked) throw new HttpError(400, `${stocked.name} has a daily stock, so it cannot be in a combo.`);
  const worth = parts.reduce((sum, p) => sum + p.price, 0);
  if (price >= worth) throw new HttpError(400, `The dishes cost ₹${worth} on their own, so the combo must cost less.`);
  const ordered = ids.map((id) => parts.find((p) => p.id === Number(id)));
  const { rows: [made] } = await db.query(
    `INSERT INTO menu_items (restaurant_id, category, name, price, image, is_veg, combo_of) VALUES ($1, 'Combos', $2, $3, $4, $5, $6) RETURNING id`,
    [restaurant.id, name, price, ordered.find((p) => p.image)?.image ?? null, parts.every((p) => p.is_veg), ordered.map((p) => p.id)],
  );
  return made;
});

export const addDish = (restaurantId, body) => transaction(async (db) => {
  const restaurant = await lockRestaurant(db, restaurantId);
  const { rows } = await db.query(
    `INSERT INTO menu_items (category, name, description, price, image, is_veg, is_bestseller, is_available, sizes, addons, tags, calories, served_from, served_until, daily_stock, is_egg, restaurant_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) RETURNING id`,
    [...readItem(body, restaurant), restaurant.id],
  );
  await saveSpice(db, rows[0].id, body);
  return rows[0];
});

/** Saves a dish. Returns a price cut its fans should hear about, for tellPriceDrop, or null. */
export const saveDish = (id, body, onlyIn) => transaction(async (db) => {
  if (!isId(id)) throw dishNotFound();
  const { rows: [item] } = await db.query('SELECT restaurant_id, combo_of FROM menu_items WHERE id = $1', [id]);
  if (!item || (onlyIn && item.restaurant_id !== onlyIn)) throw dishNotFound();
  if (item.combo_of) throw new HttpError(400, 'A combo cannot be edited. Delete it and make a new one.');
  const restaurant = await lockRestaurant(db, item.restaurant_id);
  const values = readItem(body, restaurant);
  const { rows: [{ price: oldPrice }] } = await db.query('SELECT price FROM menu_items WHERE id = $1 FOR UPDATE', [id]);
  await db.query(
    `UPDATE menu_items SET category = $1, name = $2, description = $3, price = $4, image = $5,
       is_veg = $6, is_bestseller = $7, is_available = $8, back_at = CASE WHEN $8 THEN NULL ELSE back_at END, sizes = $9, addons = $10, tags = $11, calories = $12, served_from = $13, served_until = $14, daily_stock = $15, is_egg = $16 WHERE id = $17`,
    [...values, id],
  );
  await saveSpice(db, id, body);
  if (values[3] === oldPrice) return null;
  // Read before this change is logged: only the first cut in a day is told, so a price going up and down does not spam.
  const { rowCount: cutToday } = await db.query("SELECT 1 FROM price_changes WHERE menu_item_id = $1 AND new_price < old_price AND changed_at > now() - interval '1 day'", [id]);
  await db.query('INSERT INTO price_changes (menu_item_id, restaurant_id, old_price, new_price) VALUES ($1, $2, $3, $4)', [id, item.restaurant_id, oldPrice, values[3]]);
  if (values[3] > oldPrice || cutToday) return null;
  const { rows: fans } = await db.query(
    `SELECT f.user_id FROM favourite_dishes f JOIN users u ON u.id = f.user_id
     WHERE f.menu_item_id = $1 AND u.status = 'active' AND NOT EXISTS (SELECT 1 FROM hidden_restaurants h WHERE h.user_id = f.user_id AND h.restaurant_id = $2)`,
    [id, item.restaurant_id],
  );
  return { fans: fans.map((f) => f.user_id), name: values[1], restaurantId: item.restaurant_id, restaurant: restaurant.name, was: oldPrice, now: values[3] };
});

/** A restaurant's latest price changes, newest first. */
export async function priceChanges(restaurantId) {
  const { rows } = await query(
    `SELECT p.id, m.name, p.old_price, p.new_price, p.changed_at FROM price_changes p JOIN menu_items m ON m.id = p.menu_item_id
     WHERE p.restaurant_id = $1 ORDER BY p.changed_at DESC, p.id DESC LIMIT 50`,
    [restaurantId],
  );
  return rows;
}

const IN_RESTAURANT = '($2::int IS NULL OR restaurant_id = $2)';

export const SOLD_OUT_HOURS = [1, 2, 4];

/** Sold out or available. A dish can be sold out for a few hours, after which it comes back by itself. */
export async function setDishAvailable(id, isAvailable, onlyIn = null, hours = null) {
  const value = flag(isAvailable, 'available');
  if (hours !== null && (value || !SOLD_OUT_HOURS.includes(hours))) throw new HttpError(400, 'Choose 1, 2 or 4 hours.');
  const { rowCount } = isId(id)
    ? await query(`UPDATE menu_items SET is_available = $3, back_at = now() + make_interval(hours => $4) WHERE id = $1 AND ${IN_RESTAURANT}`, [id, onlyIn, value, hours])
    : { rowCount: 0 };
  if (!rowCount) throw dishNotFound();
}

/** Brings back dishes whose time sold out is up. Returns their IDs. */
export async function returnDishes() {
  const { rows } = await query('UPDATE menu_items SET is_available = TRUE, back_at = NULL WHERE back_at <= now() AND NOT is_available RETURNING id');
  return rows.map((r) => r.id);
}

/** If the dish can be ordered again, uses up its back-in-stock alerts and returns them for tellBackInStock, or null. */
export async function backInStock(id) {
  const { rows } = await query(
    `DELETE FROM dish_alerts a USING menu_items m, restaurants r, users u
     WHERE a.menu_item_id = $1 AND m.id = a.menu_item_id AND m.is_available AND r.id = m.restaurant_id AND u.id = a.user_id
     RETURNING a.user_id, u.status, m.name, r.id AS restaurant_id, r.name AS restaurant`,
    [id],
  );
  if (!rows.length) return null;
  return { users: rows.filter((r) => r.status === 'active').map((r) => r.user_id), name: rows[0].name, restaurantId: rows[0].restaurant_id, restaurant: rows[0].restaurant };
}

export async function removeDish(id, onlyIn = null) {
  const { rowCount } = isId(id) ? await query(`DELETE FROM menu_items WHERE id = $1 AND ${IN_RESTAURANT}`, [id, onlyIn]) : { rowCount: 0 };
  if (!rowCount) throw dishNotFound();
}
