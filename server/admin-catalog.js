import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import express, { Router } from 'express';
import { query, transaction } from './db.js';
import { HttpError } from './errors.js';
import { readPin } from './geo.js';
import { isId, readInt, readText } from './input.js';

// Mounted inside the admin routes, which already require the admin role.
export const adminCatalogRoutes = Router();
export const uploadDir = process.env.UPLOAD_DIR || fileURLToPath(new URL('./uploads', import.meta.url));

adminCatalogRoutes.param('id', (req, res, next, id) => next(isId(id) ? undefined : new HttpError(404, 'Not found.')));

const isPhoto = (value) => typeof value === 'string' && /^\/(images|uploads)\/[\w-]+\.(jpg|png|webp)$/.test(value);

/** The file type by its first bytes; the name and type sent by the browser are not trusted. */
function imageType(bytes) {
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'jpg';
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

adminCatalogRoutes.post('/photos', express.raw({ type: 'image/*', limit: '5mb' }), async (req, res) => {
  const type = Buffer.isBuffer(req.body) ? imageType(req.body) : null;
  if (!type) throw new HttpError(400, 'Choose a JPG, PNG or WebP photo.');
  const name = `${randomBytes(12).toString('hex')}.${type}`;
  await mkdir(uploadDir, { recursive: true });
  await writeFile(`${uploadDir}/${name}`, req.body);
  res.status(201).json({ path: `/uploads/${name}` });
});

const flag = (value, label) => {
  if (typeof value !== 'boolean') throw new HttpError(400, `Choose yes or no for ${label}.`);
  return value;
};

function readRestaurant(body) {
  if (!isPhoto(body?.image)) throw new HttpError(400, 'Add a photo of the restaurant.');
  return [
    readText(body.name, 'the restaurant name', 2, 80),
    readText(body.cuisines, 'the cuisines', 2, 120),
    readText(body.area, 'the area', 2, 80),
    body.image,
    readInt(body.eta_minutes, 'The delivery time', 5, 180),
    readInt(body.cost_for_two, 'The cost for two', 1, 100_000),
    flag(body.pure_veg, 'pure veg'),
    flag(body.is_open, 'open'),
    ...readPin(body),
  ];
}

const nameTaken = () => new HttpError(409, 'Another restaurant already has this name.');

adminCatalogRoutes.post('/restaurants', async (req, res) => {
  const { rows } = await query(
    `INSERT INTO restaurants (name, cuisines, area, image, eta_minutes, cost_for_two, pure_veg, is_open, lat, lng)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT (name) DO NOTHING RETURNING id`,
    readRestaurant(req.body),
  );
  if (!rows[0]) throw nameTaken();
  res.status(201).json(rows[0]);
});

/** Locks a restaurant so its pure-veg setting and menu cannot disagree after simultaneous edits. */
async function lockRestaurant(db, id) {
  const { rows } = await db.query('SELECT id, pure_veg FROM restaurants WHERE id = $1 FOR UPDATE', [id]);
  if (!rows[0]) throw new HttpError(404, 'Restaurant not found.');
  return rows[0];
}

adminCatalogRoutes.put('/restaurants/:id', async (req, res) => {
  const values = readRestaurant(req.body);
  await transaction(async (db) => {
    await lockRestaurant(db, req.params.id);
    if (req.body.pure_veg) {
      const { rows } = await db.query('SELECT name FROM menu_items WHERE restaurant_id = $1 AND NOT is_veg LIMIT 1', [req.params.id]);
      if (rows[0]) throw new HttpError(409, `The menu has non-veg dishes, such as ${rows[0].name}. Remove them before marking this pure veg.`);
    }
    const { rowCount: taken } = await db.query('SELECT 1 FROM restaurants WHERE name = $1 AND id <> $2', [values[0], req.params.id]);
    if (taken) throw nameTaken();
    await db.query(
      `UPDATE restaurants SET name = $1, cuisines = $2, area = $3, image = $4, eta_minutes = $5,
         cost_for_two = $6, pure_veg = $7, is_open = $8, lat = $9, lng = $10 WHERE id = $11`,
      [...values, req.params.id],
    );
  });
  res.status(204).end();
});

adminCatalogRoutes.patch('/restaurants/:id', async (req, res) => {
  const { rowCount } = await query('UPDATE restaurants SET is_open = $1 WHERE id = $2', [flag(req.body?.is_open, 'open'), req.params.id]);
  if (!rowCount) throw new HttpError(404, 'Restaurant not found.');
  res.status(204).end();
});

adminCatalogRoutes.delete('/restaurants/:id', async (req, res) => {
  await transaction(async (db) => {
    await lockRestaurant(db, req.params.id);
    const { rowCount } = await db.query('SELECT 1 FROM orders WHERE restaurant_id = $1 LIMIT 1', [req.params.id]);
    if (rowCount) throw new HttpError(409, 'This restaurant has orders, so it cannot be deleted. Close it instead.');
    await db.query('DELETE FROM restaurants WHERE id = $1', [req.params.id]);
  });
  res.status(204).end();
});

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

adminCatalogRoutes.post('/restaurants/:id/items', async (req, res) => {
  const item = await transaction(async (db) => {
    const restaurant = await lockRestaurant(db, req.params.id);
    const { rows } = await db.query(
      `INSERT INTO menu_items (category, name, description, price, image, is_veg, is_bestseller, is_available, restaurant_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [...readItem(req.body, restaurant), restaurant.id],
    );
    return rows[0];
  });
  res.status(201).json(item);
});

const dishNotFound = () => new HttpError(404, 'Dish not found.');

adminCatalogRoutes.put('/items/:id', async (req, res) => {
  await transaction(async (db) => {
    const { rows: [item] } = await db.query('SELECT restaurant_id FROM menu_items WHERE id = $1', [req.params.id]);
    if (!item) throw dishNotFound();
    const restaurant = await lockRestaurant(db, item.restaurant_id);
    await db.query(
      `UPDATE menu_items SET category = $1, name = $2, description = $3, price = $4, image = $5,
         is_veg = $6, is_bestseller = $7, is_available = $8 WHERE id = $9`,
      [...readItem(req.body, restaurant), req.params.id],
    );
  });
  res.status(204).end();
});

adminCatalogRoutes.patch('/items/:id', async (req, res) => {
  const { rowCount } = await query('UPDATE menu_items SET is_available = $1 WHERE id = $2', [flag(req.body?.is_available, 'available'), req.params.id]);
  if (!rowCount) throw dishNotFound();
  res.status(204).end();
});

adminCatalogRoutes.delete('/items/:id', async (req, res) => {
  const { rowCount } = await query('DELETE FROM menu_items WHERE id = $1', [req.params.id]);
  if (!rowCount) throw dishNotFound();
  res.status(204).end();
});

adminCatalogRoutes.get('/coupons', async (req, res) => {
  const { rows } = await query(
    `SELECT c.*, (SELECT count(*)::int FROM orders o WHERE o.coupon_code = c.code AND o.status <> 'cancelled') AS uses
     FROM coupons c ORDER BY c.is_active DESC, c.code`,
  );
  res.json(rows);
});

/** The description is written from the numbers, so it always matches what the coupon does. */
function readCoupon(body) {
  const percent = readInt(body?.percent_off, 'The discount', 1, 100);
  const max = readInt(body.max_discount, 'The maximum discount', 1, 100_000);
  const min = readInt(body.min_order, 'The minimum order', 0, 100_000);
  const description = `${percent}% off up to ₹${max}${min ? ` on orders of ₹${min} or more` : ''}`;
  return [percent, max, min, description];
}

adminCatalogRoutes.post('/coupons', async (req, res) => {
  const code = readText(req.body?.code, 'a code', 3, 20).toUpperCase();
  if (!/^[A-Z0-9]+$/.test(code)) throw new HttpError(400, 'Use only letters and numbers in the code.');
  const { rowCount } = await query(
    `INSERT INTO coupons (code, percent_off, max_discount, min_order, description)
     VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
    [code, ...readCoupon(req.body)],
  );
  if (!rowCount) throw new HttpError(409, `${code} already exists.`);
  res.status(201).json({ code });
});

adminCatalogRoutes.put('/coupons/:code', async (req, res) => {
  const { rowCount } = await query(
    'UPDATE coupons SET percent_off = $1, max_discount = $2, min_order = $3, description = $4 WHERE code = $5',
    [...readCoupon(req.body), req.params.code],
  );
  if (!rowCount) throw new HttpError(404, 'Coupon not found.');
  res.status(204).end();
});

adminCatalogRoutes.patch('/coupons/:code', async (req, res) => {
  const { rowCount } = await query('UPDATE coupons SET is_active = $1 WHERE code = $2', [flag(req.body?.is_active, 'active'), req.params.code]);
  if (!rowCount) throw new HttpError(404, 'Coupon not found.');
  res.status(204).end();
});
