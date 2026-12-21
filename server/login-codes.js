import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { publicUser, startSession } from './auth.js';
import { query, transaction } from './db.js';
import { HttpError } from './errors.js';
import { text } from './input.js';
import { createLimiter } from './limiter.js';
import { sendLoginCode, smsIsOn } from './sms.js';

export const loginCodeRoutes = Router();
const VALID_MINUTES = 5;
const MAX_TRIES = 5;
const HOUR = 60 * 60_000;
const perPhone = createLimiter(5, HOUR);
const perAddress = createLimiter(30, HOUR);
const hash = (code) => createHash('sha256').update(code).digest();

// With MSG91 keys the code goes by text message. Without them, SMS_DEMO=1 shows it on screen instead, which lets anyone
// who knows a customer's number log in as them, so the demo is only for trying Tomato out.
const demoIsOn = () => !smsIsOn() && process.env.SMS_DEMO === '1';
const codesOn = () => smsIsOn() || demoIsOn();

function readPhone(body) {
  const phone = text(body?.phone);
  if (!/^[6-9]\d{9}$/.test(phone)) throw new HttpError(400, 'Enter a 10-digit Indian mobile number.');
  return phone;
}

loginCodeRoutes.get('/code', (req, res) => res.json({ on: codesOn() }));

/** Only for customers, so a phone number alone never opens a staff account. */
loginCodeRoutes.post('/code', async (req, res) => {
  if (!codesOn()) throw new HttpError(503, 'Logging in with a code is not set up on this site. Use your email and password.');
  const phone = readPhone(req.body);
  if (perPhone.isReached(phone) || perAddress.isReached(req.ip)) throw new HttpError(429, 'Too many codes asked for. Try again in an hour.');
  perPhone.add(phone);
  perAddress.add(req.ip);
  const { rows } = await query("SELECT id FROM users WHERE phone = $1 AND role = 'customer' AND status <> 'blocked'", [phone]);
  if (rows.length !== 1) {
    throw new HttpError(404, rows.length ? 'More than one account uses this number. Log in with your email instead.' : 'No customer account uses this number. Log in with your email, or create an account.');
  }
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await query('DELETE FROM login_codes WHERE expires_at < now()');
  await query(
    `INSERT INTO login_codes (phone, user_id, code_hash, expires_at) VALUES ($1, $2, $3, now() + make_interval(mins => $4))
     ON CONFLICT (phone) DO UPDATE SET user_id = EXCLUDED.user_id, code_hash = EXCLUDED.code_hash, attempts = 0, expires_at = EXCLUDED.expires_at`,
    [phone, rows[0].id, hash(code).toString('hex'), VALID_MINUTES],
  );
  if (smsIsOn()) await sendLoginCode(phone, code);
  res.json({ phone, demoCode: demoIsOn() ? code : undefined, minutes: VALID_MINUTES });
});

loginCodeRoutes.post('/code/login', async (req, res) => {
  if (!codesOn()) throw new HttpError(503, 'Logging in with a code is not set up on this site. Use your email and password.');
  const phone = readPhone(req.body);
  const code = text(req.body.code);
  // Wrong tries are saved even though the request then fails, so they are counted outside the rolled-back part.
  const result = await transaction(async (db) => {
    const { rows: [saved] } = await db.query('SELECT * FROM login_codes WHERE phone = $1 AND expires_at > now() FOR UPDATE', [phone]);
    if (!saved || saved.attempts >= MAX_TRIES) return { error: 'This code has expired. Ask for a new one.' };
    if (!/^\d{6}$/.test(code) || !timingSafeEqual(hash(code), Buffer.from(saved.code_hash, 'hex'))) {
      await db.query('UPDATE login_codes SET attempts = attempts + 1 WHERE phone = $1', [phone]);
      const left = MAX_TRIES - saved.attempts - 1;
      return { error: left ? `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'That code is not right. Ask for a new one.' };
    }
    await db.query('DELETE FROM login_codes WHERE phone = $1', [phone]);
    const { rows: [user] } = await db.query("SELECT * FROM users WHERE id = $1 AND status <> 'blocked'", [saved.user_id]);
    return { user };
  });
  if (result.error) throw new HttpError(401, result.error);
  if (!result.user) throw new HttpError(403, 'This account is blocked. Contact support.');
  await startSession(req, res, result.user.id);
  res.json(publicUser(result.user));
});
