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

/** Route handlers that save an uploaded photo and answer with its path. */
export const receivePhoto = [express.raw({ type: 'image/*', limit: '5mb' }), async (req, res) => {
  const type = Buffer.isBuffer(req.body) ? imageType(req.body) : null;
  if (!type) throw new HttpError(400, 'Choose a JPG, PNG or WebP photo.');
  const name = `${randomBytes(12).toString('hex')}.${type}`;
  await mkdir(uploadDir, { recursive: true });
  await writeFile(`${uploadDir}/${name}`, req.body);
  res.status(201).json({ path: `/uploads/${name}` });
}];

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
  const { rows } = await db.query('SELECT id, pure_veg FROM restaurants WHERE id = $1 FOR UPDATE', [id]);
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

/** The columns of a dish that its restaurant's menu shows. */
export const MENU_COLUMNS = `id, category, name, description, price, image, is_veg, is_bestseller, is_available,
  coalesce(sizes, '[]') AS sizes, coalesce(addons, '[]') AS addons, tags, calories,
  to_char(served_from, 'HH24:MI') AS served_from, to_char(served_until, 'HH24:MI') AS served_until, ${SERVED_NOW} AS served_now,
  daily_stock, ${STOCK_LEFT} AS stock_left`;

/** Tags a restaurant can give a dish. The last three say what it contains. */
export const DISH_TAGS = ['spicy', 'healthy', 'nuts', 'dairy', 'gluten'];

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

function readItem(body, restaurant) {
  const sizes = readOptions(body?.sizes, 'size', 1, 5).sort((a, b) => a.price - b.price);
  if (sizes.length === 1) throw new HttpError(400, 'Add at least two sizes, or none.');
  const image = body?.image || null;
  if (image && !isPhoto(image)) throw new HttpError(400, 'Choose the photo again.');
  if (restaurant.pure_veg && body.is_veg === false) throw new HttpError(400, 'This is a pure veg restaurant, so every dish must be veg.');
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
  ];
}

const dishNotFound = () => new HttpError(404, 'Dish not found.');

export const addDish = (restaurantId, body) => transaction(async (db) => {
  const restaurant = await lockRestaurant(db, restaurantId);
  const { rows } = await db.query(
    `INSERT INTO menu_items (category, name, description, price, image, is_veg, is_bestseller, is_available, sizes, addons, tags, calories, served_from, served_until, daily_stock, restaurant_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING id`,
    [...readItem(body, restaurant), restaurant.id],
  );
  return rows[0];
});

export const saveDish = (id, body, onlyIn) => transaction(async (db) => {
  if (!isId(id)) throw dishNotFound();
  const { rows: [item] } = await db.query('SELECT restaurant_id FROM menu_items WHERE id = $1', [id]);
  if (!item || (onlyIn && item.restaurant_id !== onlyIn)) throw dishNotFound();
  const restaurant = await lockRestaurant(db, item.restaurant_id);
  await db.query(
    `UPDATE menu_items SET category = $1, name = $2, description = $3, price = $4, image = $5,
       is_veg = $6, is_bestseller = $7, is_available = $8, sizes = $9, addons = $10, tags = $11, calories = $12, served_from = $13, served_until = $14, daily_stock = $15 WHERE id = $16`,
    [...readItem(body, restaurant), id],
  );
});

const IN_RESTAURANT = '($2::int IS NULL OR restaurant_id = $2)';

export async function setDishAvailable(id, isAvailable, onlyIn = null) {
  const value = flag(isAvailable, 'available');
  const { rowCount } = isId(id)
    ? await query(`UPDATE menu_items SET is_available = $3 WHERE id = $1 AND ${IN_RESTAURANT}`, [id, onlyIn, value])
    : { rowCount: 0 };
  if (!rowCount) throw dishNotFound();
}

export async function removeDish(id, onlyIn = null) {
  const { rowCount } = isId(id) ? await query(`DELETE FROM menu_items WHERE id = $1 AND ${IN_RESTAURANT}`, [id, onlyIn]) : { rowCount: 0 };
  if (!rowCount) throw dishNotFound();
}
