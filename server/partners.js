import { Router } from 'express';
import { readRestaurant } from './admin-catalog.js';
import { hashPassword, readAccount } from './auth.js';
import { query, transaction } from './db.js';
import { HttpError } from './errors.js';
import { isId, readText } from './input.js';
import { createLimiter } from './limiter.js';
import { notifyChange } from './live.js';
import { mailIsSetUp, sendMail } from './mail.js';
import { receivePhoto } from './menu.js';
import { tellAdmins } from './notify.js';

/** Open to visitors, so new owners can apply without an account. Limited, since anyone can call it. */
export const partnerRoutes = Router();
const photos = createLimiter(10, 60 * 60_000);
// Every attempt counts, so an owner can fix a few mistakes but nobody can flood the queue.
const applications = createLimiter(20, 60 * 60_000);
const limit = (limiter, message) => (req, res, next) => {
  if (limiter.isReached(req.ip)) throw new HttpError(429, message);
  limiter.add(req.ip);
  next();
};

partnerRoutes.post('/photo', limit(photos, 'Too many photos. Please try again in an hour.'), ...receivePhoto);

partnerRoutes.post('/apply', limit(applications, 'Too many applications. Please try again in an hour.'), async (req, res) => {
  // A new restaurant starts closed, so it opens once its menu is ready.
  const details = readRestaurant({ ...req.body, is_open: false });
  const owner = readAccount(req.body?.owner);
  const passwordHash = await hashPassword(owner.password);
  const { rows: [taken] } = await query('SELECT 1 FROM users WHERE email = $1 UNION ALL SELECT 1 FROM restaurants WHERE name = $2', [owner.email, details[0]]);
  if (taken) throw new HttpError(409, 'This email already has a Tomato account, or a restaurant already has this name.');
  const { rows: [row] } = await query(
    `INSERT INTO restaurant_applications (details, owner_name, email, phone, password_hash) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT DO NOTHING RETURNING id`,
    [JSON.stringify(details), owner.name, owner.email, owner.phone, passwordHash],
  );
  if (!row) throw new HttpError(409, 'An application with this email is already waiting for review.');
  notifyChange();
  tellAdmins({ title: 'New restaurant application', body: `${details[0]} in ${details[2]}`, url: '/admin/applications' });
  res.status(201).json(row);
});

/** Tells the owner by email when email is set up. Never fails the request. */
function emailOwner(application, subject, text) {
  if (!mailIsSetUp()) return;
  sendMail({ to: application.email, subject, text }).catch((err) => console.error('Application email failed:', err.message));
}

// Mounted inside the admin routes, which already require the admin role.
export const adminApplicationRoutes = Router();

adminApplicationRoutes.get('/', async (req, res) => {
  const { rows } = await query(
    `SELECT id, details, owner_name, email, phone, status, reject_reason, restaurant_id, created_at FROM restaurant_applications
     ORDER BY status = 'pending' DESC, id DESC LIMIT 100`,
  );
  const fields = ['name', 'cuisines', 'area', 'image', 'eta_minutes', 'cost_for_two', 'pure_veg', 'is_open', 'lat', 'lng', 'opens_at', 'closes_at', 'packaging_fee'];
  res.json(rows.map(({ details, ...a }) => ({ ...a, ...Object.fromEntries(fields.map((f, i) => [f, details[i]])) })));
});

/** Locks a pending application, or refuses. */
async function lockPending(db, id) {
  const { rows: [application] } = isId(id) ? await db.query('SELECT * FROM restaurant_applications WHERE id = $1 FOR UPDATE', [id]) : { rows: [] };
  if (!application) throw new HttpError(404, 'Application not found.');
  if (application.status !== 'pending') throw new HttpError(409, 'This application has already been answered.');
  return application;
}

adminApplicationRoutes.post('/:id/approve', async (req, res) => {
  const application = await transaction(async (db) => {
    const a = await lockPending(db, req.params.id);
    const { rows: [user] } = await db.query(
      `INSERT INTO users (name, email, phone, password_hash, role) VALUES ($1, $2, $3, $4, 'restaurant') ON CONFLICT DO NOTHING RETURNING id`,
      [a.owner_name, a.email, a.phone, a.password_hash],
    );
    if (!user) throw new HttpError(409, 'Someone has since made an account with this email. Reject the application and ask the owner to apply with another email.');
    const { rows: [restaurant] } = await db.query(
      `INSERT INTO restaurants (name, cuisines, area, image, eta_minutes, cost_for_two, pure_veg, is_open, lat, lng, opens_at, closes_at, packaging_fee, owner_id)
       SELECT d->>0, d->>1, d->>2, d->>3, (d->>4)::int, (d->>5)::int, (d->>6)::boolean, (d->>7)::boolean, (d->>8)::float, (d->>9)::float, (d->>10)::time, (d->>11)::time, (d->>12)::int, $2
       FROM (SELECT $1::jsonb AS d) x ON CONFLICT (name) DO NOTHING RETURNING id`,
      [JSON.stringify(a.details), user.id],
    );
    if (!restaurant) throw new HttpError(409, 'A restaurant with this name has since been added. Reject the application and ask the owner to use another name.');
    await db.query("UPDATE restaurant_applications SET status = 'approved', restaurant_id = $1, password_hash = '' WHERE id = $2", [restaurant.id, a.id]);
    return { ...a, restaurant_id: restaurant.id };
  });
  notifyChange();
  emailOwner(application, `${application.details[0]} is now on Tomato`, `Hi ${application.owner_name},\n\nYour restaurant has been approved. Log in to Tomato with ${application.email} and the password you chose, add your menu, then open for orders.`);
  res.json({ restaurant_id: application.restaurant_id });
});

adminApplicationRoutes.post('/:id/reject', async (req, res) => {
  const reason = readText(req.body?.reason, 'a reason the owner will understand', 3, 200);
  const application = await transaction(async (db) => {
    const a = await lockPending(db, req.params.id);
    await db.query("UPDATE restaurant_applications SET status = 'rejected', reject_reason = $1, password_hash = '' WHERE id = $2", [reason, a.id]);
    return a;
  });
  notifyChange();
  emailOwner(application, 'Your Tomato application', `Hi ${application.owner_name},\n\nWe could not add ${application.details[0]} to Tomato: ${reason}\n\nYou are welcome to apply again.`);
  res.status(204).end();
});
