import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { Router } from 'express';
import { query, transaction } from './db.js';
import { goOffline } from './dispatch.js';
import { HttpError } from './errors.js';
import { isCity } from './geo.js';
import { VEHICLES } from './schedule.js';
import { text } from './input.js';
import { createLimiter } from './limiter.js';
import { notifyAccount, notifyChange } from './live.js';
import { mailIsSetUp, sendMail } from './mail.js';
import { sendLoginCode, smsIsOn } from './sms.js';

const scryptAsync = promisify(scrypt);
const COOKIE = 'tomato_session';
const SESSION_DAYS = 14;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, 64);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

async function passwordMatches(password, stored) {
  const [salt, key] = stored.split(':').map((part) => Buffer.from(part, 'hex'));
  return timingSafeEqual(key, await scryptAsync(password, salt, 64));
}

// Checked when the email is unknown, so response time does not reveal which emails exist.
const unknownUserHash = await hashPassword(randomBytes(16).toString('hex'));

const hashToken = (token) => createHash('sha256').update(token).digest('hex');

function readToken(req) {
  const pair = (req.headers.cookie ?? '').split('; ').find((c) => c.startsWith(`${COOKIE}=`));
  return pair?.slice(COOKIE.length + 1);
}

const cookieOptions = (req) => ({ httpOnly: true, sameSite: 'lax', secure: req.secure, path: '/' });

export async function startSession(req, res, userId) {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await query('DELETE FROM sessions WHERE expires_at < now()');
  await query('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [hashToken(token), userId, expires]);
  res.cookie(COOKIE, token, { ...cookieOptions(req), expires });
}

export const publicUser = ({ id, name, email, phone, role, status, vehicle, city, restaurant_id: restaurantId, allergies }) => ({
  id, name, email, phone, role, status, vehicle, city, ...(restaurantId && { restaurant_id: restaurantId }), ...(allergies?.length && { allergies }),
});

/** The user for a request's session, or null. Only the token's hash is stored. */
export async function findUser(req) {
  const token = readToken(req);
  if (!token) return null;
  const { rows } = await query(
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now() AND u.status <> 'blocked'`,
    [hashToken(token)],
  );
  return rows[0] ? publicUser(rows[0]) : null;
}

export async function loadUser(req, res, next) {
  req.user = await findUser(req);
  next();
}

export const requireRole = (role) => (req, res, next) => {
  if (!req.user) throw new HttpError(401, 'Please log in to continue.');
  if (req.user.role !== role) throw new HttpError(403, 'Your account does not have access to this.');
  next();
};

export function readPassword(value) {
  const password = typeof value === 'string' ? value : '';
  if (password.length < 8 || password.length > 128) throw new HttpError(400, 'Use a password of 8 to 128 characters.');
  return password;
}

/** The details every new account needs. */
export function readAccount(body) {
  const user = { name: text(body?.name), email: text(body?.email).toLowerCase(), phone: text(body?.phone) };
  if (user.name.length < 2 || user.name.length > 80) throw new HttpError(400, 'Enter a full name.');
  if (user.email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user.email)) throw new HttpError(400, 'Enter a valid email address.');
  if (!/^[6-9]\d{9}$/.test(user.phone)) throw new HttpError(400, 'Enter a 10-digit Indian mobile number.');
  return { ...user, password: readPassword(body.password) };
}

function readSignup(body) {
  // Admin and restaurant accounts cannot be created through sign-up.
  if (!['customer', 'agent'].includes(body.role)) throw new HttpError(400, 'Choose a customer or delivery agent account.');
  const user = { ...readAccount(body), role: body.role, vehicle: text(body.vehicle) || null, city: text(body.city) || 'bhubaneswar' };
  if (user.role === 'customer') Object.assign(user, { vehicle: null, city: null });
  else if (!VEHICLES.includes(user.vehicle)) throw new HttpError(400, 'Choose your vehicle.');
  else if (!isCity(user.city)) throw new HttpError(400, 'Choose the city you will deliver in.');
  return user;
}

const MINUTE = 60 * 1000;
const accountFailures = createLimiter(10, 15 * MINUTE);
// Higher, because people on one network can share an address.
const addressFailures = createLimiter(50, 15 * MINUTE);
const signups = createLimiter(30, 60 * MINUTE);

export const authRoutes = Router();

authRoutes.post('/signup', async (req, res) => {
  const user = readSignup(req.body ?? {});
  if (signups.isReached(req.ip)) throw new HttpError(429, 'Too many new accounts from this network. Try again in an hour.');
  signups.add(req.ip);
  const status = user.role === 'agent' ? 'pending' : 'active';
  const invite = user.role === 'customer' ? text(req.body.invite).toUpperCase() : '';
  const { rows: [inviter] } = invite ? await query('SELECT id FROM users WHERE invite_code = $1', [invite]) : { rows: [] };
  if (invite && !inviter) throw new HttpError(400, 'This invite code is not valid. Check it, or leave it empty.');
  const { rows } = await query(
    `INSERT INTO users (name, email, phone, password_hash, role, status, vehicle, invited_by, city)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT DO NOTHING RETURNING *`,
    [user.name, user.email, user.phone, await hashPassword(user.password), user.role, status, user.vehicle, inviter?.id, user.city],
  );
  if (!rows[0]) throw new HttpError(409, 'An account with this email already exists. Log in instead.');
  await startSession(req, res, rows[0].id);
  if (user.role === 'agent') notifyChange();
  res.status(201).json(publicUser(rows[0]));
});

authRoutes.post('/login', async (req, res) => {
  const email = text(req.body?.email).toLowerCase();
  const password = typeof req.body?.password === 'string' ? req.body.password.slice(0, 129) : '';
  const key = `${req.ip} ${email}`;
  if (accountFailures.isReached(key) || addressFailures.isReached(req.ip)) throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');

  // Counted before the slow check so parallel requests cannot slip past the limit.
  accountFailures.add(key);
  addressFailures.add(req.ip);
  const { rows } = await query('SELECT * FROM users WHERE lower(email) = $1', [email]);
  const matches = await passwordMatches(password, rows[0]?.password_hash ?? unknownUserHash);
  if (!rows[0] || !matches) throw new HttpError(401, 'Email or password is incorrect.');
  accountFailures.clear(key);
  addressFailures.undo(req.ip);
  if (rows[0].status === 'blocked') throw new HttpError(403, 'This account is blocked. Contact support.');
  if (['admin', 'support'].includes(rows[0].role) && (canText(rows[0]) || mailIsSetUp())) return res.json(await startSecondStep(rows[0]));

  await startSession(req, res, rows[0].id);
  res.json(publicUser(rows[0]));
});

const ADMIN_CODE_MINUTES = 10;
const ADMIN_CODE_TRIES = 5;
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const canText = (user) => smsIsOn() && /^[6-9]\d{9}$/.test(user.phone);

/**
 * Admins prove it is them a second way: a code by text message, or by email when SMS is not set up.
 * shortcut: with neither able to reach the admin, they log in with the password alone, so a site without them is not locked out. Set up email, or SMS and the admin's phone, before going live.
 */
async function startSecondStep(user) {
  const token = randomBytes(24).toString('base64url');
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await query('DELETE FROM admin_login_codes WHERE user_id = $1 OR expires_at < now()', [user.id]);
  await query(
    'INSERT INTO admin_login_codes (token_hash, user_id, code_hash, expires_at) VALUES ($1, $2, $3, now() + make_interval(mins => $4))',
    [sha256(token), user.id, sha256(code), ADMIN_CODE_MINUTES],
  );
  if (canText(user)) {
    await sendLoginCode(user.phone, code);
    return { twoStep: true, token, sentTo: `your phone ending ${user.phone.slice(-4)}`, minutes: ADMIN_CODE_MINUTES };
  }
  try {
    await sendMail({ to: user.email, subject: 'Your Tomato admin login code', text: `Your code is ${code}. It works for ${ADMIN_CODE_MINUTES} minutes. If you did not just log in, change your password now.` });
  } catch (error) {
    console.error('Admin code email failed:', error.message);
    throw new HttpError(502, 'We could not send your login code. Try again in a minute.');
  }
  return { twoStep: true, token, sentTo: user.email, minutes: ADMIN_CODE_MINUTES };
}

authRoutes.post('/login/code', async (req, res) => {
  const token = text(req.body?.token);
  const code = text(req.body?.code);
  // Wrong tries are saved even though the request then fails, so they are returned rather than thrown.
  const result = await transaction(async (db) => {
    const { rows: [saved] } = await db.query('SELECT * FROM admin_login_codes WHERE token_hash = $1 AND expires_at > now() FOR UPDATE', [sha256(token)]);
    if (!saved || saved.attempts >= ADMIN_CODE_TRIES) return { error: 'This code has expired. Log in again to get a new one.' };
    if (!/^\d{6}$/.test(code) || !timingSafeEqual(Buffer.from(sha256(code)), Buffer.from(saved.code_hash))) {
      await db.query('UPDATE admin_login_codes SET attempts = attempts + 1 WHERE token_hash = $1', [saved.token_hash]);
      const left = ADMIN_CODE_TRIES - saved.attempts - 1;
      return { error: left ? `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'That code is not right. Log in again to get a new one.' };
    }
    await db.query('DELETE FROM admin_login_codes WHERE token_hash = $1', [saved.token_hash]);
    const { rows: [user] } = await db.query("SELECT * FROM users WHERE id = $1 AND status <> 'blocked'", [saved.user_id]);
    return { user };
  });
  if (result.error) throw new HttpError(401, result.error);
  if (!result.user) throw new HttpError(403, 'This account is blocked. Contact support.');
  await startSession(req, res, result.user.id);
  res.json(publicUser(result.user));
});

authRoutes.post('/logout', async (req, res) => {
  const token = readToken(req);
  if (token) await query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
  if (req.user?.role === 'agent') {
    await goOffline(req.user.id);
    notifyChange();
  }
  res.clearCookie(COOKIE, cookieOptions(req));
  res.status(204).end();
});

/**
 * A customer deletes their account. Orders, bills and reviews stay for the restaurants' records, without anything that says who they were.
 * Their wallet balance is given up, as the page warns.
 */
authRoutes.post('/delete-account', async (req, res) => {
  if (req.user?.role !== 'customer') throw new HttpError(403, 'Only customer accounts can be deleted here. Contact Tomato support to close other accounts.');
  const key = `password ${req.user.id}`;
  if (accountFailures.isReached(key)) throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');
  accountFailures.add(key);
  const password = typeof req.body?.password === 'string' ? req.body.password.slice(0, 129) : '';
  await transaction(async (db) => {
    const { rows: [user] } = await db.query('SELECT password_hash FROM users WHERE id = $1 FOR UPDATE', [req.user.id]);
    if (!await passwordMatches(password, user.password_hash)) throw new HttpError(400, 'Your password is incorrect.');
    const { rows: [busy] } = await db.query(
      "SELECT 1 FROM orders WHERE customer_id = $1 AND status IN ('awaiting_payment', 'placed', 'confirmed', 'preparing', 'ready', 'picked_up') LIMIT 1", [req.user.id],
    );
    if (busy) throw new HttpError(409, 'You have an order on the way. You can delete your account once it is delivered or cancelled.');
    const mine = 'SELECT id FROM orders WHERE customer_id = $1';
    await db.query(
      `UPDATE orders SET address = 'Removed', directions = '', note = '', instructions = '{}', recipient_name = NULL, recipient_phone = NULL,
         lat = NULL, lng = NULL, route = NULL, share_token = NULL WHERE customer_id = $1`,
      [req.user.id],
    );
    await db.query(`DELETE FROM messages WHERE order_id IN (${mine})`, [req.user.id]);
    await db.query(`DELETE FROM support_messages WHERE NOT from_admin AND request_id IN (SELECT id FROM support_requests WHERE order_id IN (${mine}))`, [req.user.id]);
    await db.query("UPDATE table_bookings SET note = '' WHERE customer_id = $1", [req.user.id]);
    await db.query('DELETE FROM customer_notes WHERE customer_id = $1', [req.user.id]);
    for (const table of ['addresses', 'favourites', 'favourite_dishes', 'dish_alerts', 'coupon_sends', 'hidden_restaurants', 'notifications', 'login_codes', 'password_resets', 'sessions']) {
      await db.query(`DELETE FROM ${table} WHERE user_id = $1`, [req.user.id]);
    }
    await db.query(
      `UPDATE users SET name = 'Deleted user', email = 'deleted-' || id || '@deleted.invalid', phone = '', password_hash = $2, status = 'blocked',
         lat = NULL, lng = NULL, city = NULL, gold_until = NULL, invite_code = NULL, profile_public = false, allergies = '{}', monthly_budget = NULL, deleted_at = now() WHERE id = $1`,
      [req.user.id, await hashPassword(randomBytes(32).toString('hex'))],
    );
  });
  accountFailures.clear(key);
  notifyAccount(req.user.id);
  res.clearCookie(COOKIE, cookieOptions(req));
  res.status(204).end();
});

const ALLERGENS = ['nuts', 'dairy', 'gluten'];
/** A customer's allergies, from the allergen tags restaurants put on dishes. */
authRoutes.put('/allergies', async (req, res) => {
  if (req.user?.role !== 'customer') throw new HttpError(403, 'Your account does not have access to this.');
  const { allergies } = req.body ?? {};
  if (!Array.isArray(allergies) || !allergies.every((a) => ALLERGENS.includes(a))) throw new HttpError(400, 'Choose from nuts, dairy and gluten.');
  await query('UPDATE users SET allergies = $1 WHERE id = $2', [ALLERGENS.filter((a) => allergies.includes(a)), req.user.id]);
  notifyAccount(req.user.id);
  res.status(204).end();
});

/** Staff set their own mobile number, which login codes can be texted to. Other people give theirs when signing up. */
authRoutes.put('/phone', async (req, res) => {
  if (!['admin', 'support'].includes(req.user?.role)) throw new HttpError(403, 'Your account does not have access to this.');
  const phone = text(req.body?.phone);
  if (!/^[6-9]\d{9}$/.test(phone)) throw new HttpError(400, 'Enter a 10-digit Indian mobile number.');
  await query('UPDATE users SET phone = $1 WHERE id = $2', [phone, req.user.id]);
  notifyAccount(req.user.id);
  res.status(204).end();
});

/** Changes the password and logs out every other device. */
authRoutes.post('/password', async (req, res) => {
  if (!req.user) throw new HttpError(401, 'Please log in to continue.');
  const password = readPassword(req.body?.password);
  const current = typeof req.body.current === 'string' ? req.body.current.slice(0, 129) : '';
  const key = `password ${req.user.id}`;
  if (accountFailures.isReached(key)) throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');
  accountFailures.add(key);
  const { rows: [user] } = await query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
  if (!await passwordMatches(current, user.password_hash)) throw new HttpError(400, 'Your current password is incorrect.');
  accountFailures.clear(key);
  await query('UPDATE users SET password_hash = $1 WHERE id = $2', [await hashPassword(password), req.user.id]);
  await query('DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2', [req.user.id, hashToken(readToken(req))]);
  notifyAccount(req.user.id);
  res.status(204).end();
});

authRoutes.get('/me', (req, res) => res.json(req.user));

/** Creates the first admin from ADMIN_EMAIL and ADMIN_PASSWORD. An existing admin is never changed. */
export async function ensureAdmin() {
  const { rowCount } = await query("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1");
  if (rowCount) return;
  const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD || ADMIN_PASSWORD.length < 8) {
    console.warn('No admin account yet. Set ADMIN_EMAIL and ADMIN_PASSWORD (8+ characters) in .env and restart.');
    return;
  }
  const result = await query(
    `INSERT INTO users (name, email, phone, password_hash, role)
     VALUES ('Tomato Admin', $1, '', $2, 'admin') ON CONFLICT DO NOTHING`,
    [ADMIN_EMAIL.trim().toLowerCase(), await hashPassword(ADMIN_PASSWORD)],
  );
  if (result.rowCount) console.log(`Created admin account ${ADMIN_EMAIL}`);
  else console.warn('ADMIN_EMAIL already belongs to another account. Use a different email in .env.');
}
