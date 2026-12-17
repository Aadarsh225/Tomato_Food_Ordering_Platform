import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { query, transaction } from './db.js';
import { HttpError } from './errors.js';
import { isId, readInt, readText } from './input.js';

// Menu changes shared by admins and restaurants. A restaurant passes its own ID as `onlyIn`,
// so it can never reach another restaurant's dishes.

export const uploadDir = process.env.UPLOAD_DIR || fileURLToPath(new URL('./uploads', import.meta.url));

export const isPhoto = (value) => typeof value === 'string' && /^\/(images|uploads)\/[\w-]+\.(jpg|png|webp)$/.test(value);

/** The file type by its first bytes; the name and type sent by the browser are not trusted. */
function imageType(bytes) {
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

function readItem(body, restaurant) {
  const image = body?.image || null;
  if (image && !isPhoto(image)) throw new HttpError(400, 'Choose the photo again.');
  if (restaurant.pure_veg && body.is_veg === false) throw new HttpError(400, 'This is a pure veg restaurant, so every dish must be veg.');
  return [
    readText(body?.category, 'a category', 2, 40),
    readText(body.name, 'the dish name', 2, 80),
    readText(body.description, 'a description', 0, 200),
    readInt(body.price, 'The price', 1, 100_000),
    image,
    flag(body.is_veg, 'veg'),
    flag(body.is_bestseller, 'bestseller'),
    flag(body.is_available, 'available'),
  ];
}

const dishNotFound = () => new HttpError(404, 'Dish not found.');

export const addDish = (restaurantId, body) => transaction(async (db) => {
  const restaurant = await lockRestaurant(db, restaurantId);
  const { rows } = await db.query(
    `INSERT INTO menu_items (category, name, description, price, image, is_veg, is_bestseller, is_available, restaurant_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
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
       is_veg = $6, is_bestseller = $7, is_available = $8 WHERE id = $9`,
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
