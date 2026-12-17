import { createHash, randomBytes } from 'node:crypto';
import { Router } from 'express';
import { hashPassword, readPassword } from './auth.js';
import { query, transaction } from './db.js';
import { HttpError } from './errors.js';
import { text } from './input.js';
import { createLimiter } from './limiter.js';
import { notifyAccount } from './live.js';
import { mailIsSetUp, sendMail } from './mail.js';

export const passwordResetRoutes = Router();
const VALID_MINUTES = 30;
const HOUR = 60 * 60_000;
const perEmail = createLimiter(3, HOUR);
const perAddress = createLimiter(20, HOUR);
const hashToken = (token) => createHash('sha256').update(token).digest('hex');
// From settings, not from the request, so nobody can send a link that leads to their own site.
const appUrl = () => process.env.APP_URL || `http://localhost:${process.env.PORT || 5000}`;

async function sendLink(email) {
  const { rows: [user] } = await query("SELECT id, name, email FROM users WHERE lower(email) = $1 AND status <> 'blocked'", [email]);
  if (!user) return;
  const token = randomBytes(32).toString('base64url');
  await query('DELETE FROM password_resets WHERE user_id = $1 OR expires_at < now()', [user.id]);
  await query('INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(mins => $3))', [hashToken(token), user.id, VALID_MINUTES]);
  await sendMail({
    to: user.email,
    subject: 'Choose a new Tomato password',
    // After #, so the token is not sent to any server or kept in its logs when the link opens.
    text: `Hello ${user.name.split(' ')[0]},\n\nUse this link within ${VALID_MINUTES} minutes to choose a new password:\n\n${appUrl()}/reset-password#${token}\n\nIf you did not ask for this, ignore this email. Your password has not changed.\n\nTomato`,
  });
}

/** Gives the same answer whether or not the email has an account. */
passwordResetRoutes.post('/forgot', async (req, res) => {
  if (!mailIsSetUp()) throw new HttpError(503, 'Password reset by email is not set up on this site yet.');
  const email = text(req.body?.email).toLowerCase();
  if (!email.includes('@') || email.length > 200) throw new HttpError(400, 'Enter a valid email address.');
  if (perEmail.isReached(email) || perAddress.isReached(req.ip)) throw new HttpError(429, 'Too many requests. Try again in an hour.');
  perEmail.add(email);
  perAddress.add(req.ip);
  // Not waited for, so the response time does not show whether the account exists.
  sendLink(email).catch((err) => console.error('Could not send a password reset email:', err.message));
  res.status(204).end();
});

passwordResetRoutes.post('/reset', async (req, res) => {
  const password = readPassword(req.body?.password);
  const token = text(req.body.token);
  const passwordHash = await hashPassword(password);
  const userId = await transaction(async (db) => {
    const { rows: [reset] } = await db.query('DELETE FROM password_resets WHERE token_hash = $1 AND expires_at > now() RETURNING user_id', [hashToken(token)]);
    if (!reset) throw new HttpError(409, 'This link has expired or was already used. Ask for a new one.');
    await db.query('UPDATE users SET password_hash = $1 WHERE id = $2', [passwordHash, reset.user_id]);
    await db.query('DELETE FROM sessions WHERE user_id = $1', [reset.user_id]);
    return reset.user_id;
  });
  notifyAccount(userId);
  res.status(204).end();
});
