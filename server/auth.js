import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { Router } from 'express';
import { query } from './db.js';
import { goOffline } from './dispatch.js';
import { HttpError } from './errors.js';
import { isCity } from './geo.js';
import { text } from './input.js';
import { createLimiter } from './limiter.js';
import { notifyAccount, notifyChange } from './live.js';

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

export const publicUser = ({ id, name, email, phone, role, status, vehicle, city }) => ({ id, name, email, phone, role, status, vehicle, city });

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
  else if (!['Bicycle', 'Scooter', 'Motorcycle'].includes(user.vehicle)) throw new HttpError(400, 'Choose your vehicle.');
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

  await startSession(req, res, rows[0].id);
  res.json(publicUser(rows[0]));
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
