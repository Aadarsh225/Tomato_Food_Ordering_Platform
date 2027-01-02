import { Router } from 'express';
import { query, transaction } from './db.js';
import { HttpError } from './errors.js';
import { readPin } from './geo.js';
import { isId, readInt, readText } from './input.js';
import { readHours } from './schedule.js';
import { importMenu } from './menu-import.js';
import { notifyUser } from './live.js';
import { tellBackInStock, tellPriceDrop } from './notify.js';
import { addDish, backInStock, flag, isPhoto, lockRestaurant, priceChanges, receivePhoto, removeDish, saveDish, setDishAvailable } from './menu.js';
import { reviewsOf } from './reviews.js';

// Mounted inside the admin routes, which already require the admin role.
export const adminCatalogRoutes = Router();

adminCatalogRoutes.param('id', (req, res, next, id) => next(isId(id) ? undefined : new HttpError(404, 'Not found.')));

adminCatalogRoutes.post('/photos', receivePhoto);

export function readRestaurant(body) {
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
    ...readHours(body),
    readInt(body.packaging_fee ?? 0, 'The packaging charge', 0, 100),
  ];
}

const HYGIENE = ['excellent', 'very_good', 'good', 'needs_improvement'];

/** Set only by the admin, so a partner's application starts with the usual range and no licence or rating. */
function readAdminOnly(body) {
  const licence = body.fssai_licence || null;
  if (licence !== null && !(typeof licence === 'string' && /^\d{14}$/.test(licence))) throw new HttpError(400, 'The food licence number has 14 digits.');
  const rating = body.hygiene_rating || null;
  if (rating !== null && !HYGIENE.includes(rating)) throw new HttpError(400, 'Choose a hygiene rating from the list.');
  const checkedOn = rating && body.hygiene_checked_on;
  if (rating && !(/^\d{4}-\d{2}-\d{2}$/.test(checkedOn) && !Number.isNaN(Date.parse(checkedOn)) && new Date(checkedOn) <= new Date())) {
    throw new HttpError(400, 'Enter the day of the hygiene inspection. It cannot be in the future.');
  }
  return [readInt(body.delivery_km ?? 12, 'The delivery range', 1, 30), licence, rating, checkedOn || null];
}

const nameTaken = () => new HttpError(409, 'Another restaurant already has this name.');

adminCatalogRoutes.post('/restaurants', async (req, res) => {
  const { rows } = await query(
    `INSERT INTO restaurants (name, cuisines, area, image, eta_minutes, cost_for_two, pure_veg, is_open, lat, lng, opens_at, closes_at, packaging_fee, delivery_km, fssai_licence, hygiene_rating, hygiene_checked_on)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) ON CONFLICT (name) DO NOTHING RETURNING id`,
    [...readRestaurant(req.body), ...readAdminOnly(req.body)],
  );
  if (!rows[0]) throw nameTaken();
  res.status(201).json(rows[0]);
});

adminCatalogRoutes.put('/restaurants/:id', async (req, res) => {
  const values = [...readRestaurant(req.body), ...readAdminOnly(req.body)];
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
         cost_for_two = $6, pure_veg = $7, is_open = $8, lat = $9, lng = $10, opens_at = $11, closes_at = $12, packaging_fee = $13, delivery_km = $14,
         fssai_licence = $15, hygiene_rating = $16, hygiene_checked_on = $17 WHERE id = $18`,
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
    const { rows: [restaurant] } = await db.query('DELETE FROM restaurants WHERE id = $1 RETURNING owner_id', [req.params.id]);
    if (restaurant.owner_id) await db.query('DELETE FROM users WHERE id = $1', [restaurant.owner_id]);
  });
  res.status(204).end();
});

adminCatalogRoutes.post('/restaurants/:id/items', async (req, res) => res.status(201).json(await addDish(req.params.id, req.body)));
adminCatalogRoutes.post('/restaurants/:id/menu/import', async (req, res) => res.json(await importMenu(req.params.id, req.body?.csv, req.body?.save === true)));

adminCatalogRoutes.put('/items/:id', async (req, res) => {
  tellPriceDrop(await saveDish(req.params.id, req.body));
  tellBackInStock(await backInStock(req.params.id));
  res.status(204).end();
});

adminCatalogRoutes.patch('/items/:id', async (req, res) => {
  await setDishAvailable(req.params.id, req.body?.is_available, null, req.body?.hours ?? null);
  tellBackInStock(await backInStock(req.params.id));
  res.status(204).end();
});

adminCatalogRoutes.delete('/items/:id', async (req, res) => {
  await removeDish(req.params.id);
  res.status(204).end();
});

adminCatalogRoutes.get('/restaurants/:id/price-changes', async (req, res) => {
  if (!isId(req.params.id)) throw new HttpError(404, 'Restaurant not found.');
  res.json(await priceChanges(req.params.id));
});
adminCatalogRoutes.get('/restaurants/:id/reviews', async (req, res) => res.json(await reviewsOf(req.params.id, { withHidden: true })));

adminCatalogRoutes.patch('/reviews/:id', async (req, res) => {
  const { rowCount } = await query('UPDATE reviews SET is_hidden = $1 WHERE order_id = $2', [flag(req.body?.is_hidden, 'hidden'), req.params.id]);
  if (!rowCount) throw new HttpError(404, 'Review not found.');
  res.status(204).end();
});

adminCatalogRoutes.get('/coupons', async (req, res) => {
  const { rows } = await query(
    `SELECT c.*, (SELECT name FROM restaurants r WHERE r.id = c.restaurant_id) AS restaurant_name, (SELECT count(*)::int FROM orders o WHERE o.coupon_code = c.code AND o.status <> 'cancelled') AS uses,
       (SELECT count(*)::int FROM coupon_sends s WHERE s.code = c.code) AS sent
     FROM coupons c ORDER BY c.is_active DESC, c.code`,
  );
  res.json(rows);
});

/** The description is written from the numbers, so it always matches what the coupon does. */
async function readCoupon(body) {
  const percent = readInt(body?.percent_off, 'The discount', 1, 100);
  const max = readInt(body.max_discount, 'The maximum discount', 1, 100_000);
  const min = readInt(body.min_order, 'The minimum order', 0, 100_000);
  const description = `${percent}% off up to ₹${max}${min ? ` on orders of ₹${min} or more` : ''}`;
  const restaurantId = body.restaurant_id ?? null;
  if (restaurantId !== null) {
    const { rowCount } = isId(restaurantId) ? await query('SELECT 1 FROM restaurants WHERE id = $1', [restaurantId]) : { rowCount: 0 };
    if (!rowCount) throw new HttpError(400, 'Choose a restaurant from the list.');
  }
  return [percent, max, min, description, restaurantId];
}

adminCatalogRoutes.post('/coupons', async (req, res) => {
  const code = readText(req.body?.code, 'a code', 3, 20).toUpperCase();
  if (!/^[A-Z0-9]+$/.test(code)) throw new HttpError(400, 'Use only letters and numbers in the code.');
  const { rowCount } = await query(
    `INSERT INTO coupons (code, percent_off, max_discount, min_order, description, restaurant_id)
     VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
    [code, ...await readCoupon(req.body)],
  );
  if (!rowCount) throw new HttpError(409, `${code} already exists.`);
  res.status(201).json({ code });
});

adminCatalogRoutes.put('/coupons/:code', async (req, res) => {
  const { rowCount } = await query(
    'UPDATE coupons SET percent_off = $1, max_discount = $2, min_order = $3, description = $4, restaurant_id = $5 WHERE code = $6',
    [...await readCoupon(req.body), req.params.code],
  );
  if (!rowCount) throw new HttpError(404, 'Coupon not found.');
  res.status(204).end();
});

export const LAPSED_DAYS = [30, 60, 90];

/**
 * Sends an active coupon to customers whose last delivered order was more than the given days ago,
 * from the coupon's restaurant when it has one. Each customer gets a coupon once.
 */
adminCatalogRoutes.post('/coupons/:code/send-lapsed', async (req, res) => {
  const days = req.body?.days;
  if (!LAPSED_DAYS.includes(days)) throw new HttpError(400, 'Choose 30, 60 or 90 days.');
  const { rows: [coupon] } = await query('SELECT code, description, restaurant_id, is_active, (SELECT name FROM restaurants r WHERE r.id = c.restaurant_id) AS restaurant FROM coupons c WHERE code = $1', [req.params.code]);
  if (!coupon) throw new HttpError(404, 'Coupon not found.');
  if (!coupon.is_active) throw new HttpError(409, 'Turn the coupon on first.');
  const { rows } = await query(
    `INSERT INTO coupon_sends (code, user_id)
     SELECT $1, u.id FROM users u
     WHERE u.role = 'customer' AND u.status = 'active' AND u.deleted_at IS NULL
       AND (SELECT max(o.delivered_at) FROM orders o WHERE o.customer_id = u.id AND o.status = 'delivered' AND ($2::int IS NULL OR o.restaurant_id = $2))
         < now() - make_interval(days => $3)
     ON CONFLICT DO NOTHING RETURNING user_id`,
    [coupon.code, coupon.restaurant_id, days],
  );
  for (const { user_id: id } of rows) {
    notifyUser(id, {
      title: `We miss you! Here is ${coupon.code}`,
      body: `${coupon.description}${coupon.restaurant ? ` at ${coupon.restaurant}` : ''}. Enter ${coupon.code} at checkout.`,
      url: coupon.restaurant_id ? `/restaurants/${coupon.restaurant_id}` : '/',
    });
  }
  res.json({ sent: rows.length });
});

adminCatalogRoutes.patch('/coupons/:code', async (req, res) => {
  const { rowCount } = await query('UPDATE coupons SET is_active = $1 WHERE code = $2', [flag(req.body?.is_active, 'active'), req.params.code]);
  if (!rowCount) throw new HttpError(404, 'Coupon not found.');
  res.status(204).end();
});
