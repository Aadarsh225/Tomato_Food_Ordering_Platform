import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { requireRole } from './auth.js';
import { query, transaction } from './db.js';
import { HttpError } from './errors.js';
import { readInt } from './input.js';
import { notifyOwnPages } from './live.js';
import { razorpayIsSetUp } from './payments.js';
import { GOLD } from './pricing.js';
import { INVITE_REWARD, addEntry, lockCustomer, walletBalance } from './wallet.js';

const MAX_BALANCE = 10_000;
// A membership can be renewed only near its end, so a repeated click cannot charge twice.
const RENEW_WITHIN_DAYS = 14;

export const walletRoutes = Router();
walletRoutes.use(requireRole('customer'));

walletRoutes.get('/', async (req, res) => {
  const me = [req.user.id];
  const { rows: [user] } = await query(
    `UPDATE users SET invite_code = coalesce(invite_code, $2) WHERE id = $1
     RETURNING invite_code, CASE WHEN gold_until > now() THEN gold_until END AS gold_until,
       coalesce(gold_until < now() + make_interval(days => $3), TRUE) AS can_join`,
    [req.user.id, randomBytes(4).toString('hex').toUpperCase(), RENEW_WITHIN_DAYS],
  );
  const { rows: entries } = await query('SELECT id, amount, kind, order_id, created_at FROM wallet_entries WHERE user_id = $1 ORDER BY id DESC LIMIT 50', me);
  const { rows: [saved] } = await query("SELECT coalesce(sum(gold_saved), 0)::int AS saved FROM orders WHERE customer_id = $1 AND status NOT IN ('cancelled', 'awaiting_payment')", me);
  const { rows: [invites] } = await query("SELECT count(*)::int AS friends, coalesce(sum(amount), 0)::int AS earned FROM wallet_entries WHERE user_id = $1 AND kind = 'invite'", me);
  res.json({
    balance: await walletBalance({ query }, req.user.id), entries, can_pay_demo: !razorpayIsSetUp(),
    gold: { ...GOLD, until: user.gold_until, can_join: user.can_join, saved: saved.saved },
    invite: { code: user.invite_code, reward: INVITE_REWARD, ...invites },
  });
});

// shortcut: only demo payments can add money or buy Gold, add a Razorpay order here before going live.
function requireDemo() {
  if (razorpayIsSetUp()) throw new HttpError(409, 'This cannot be paid for online yet.');
}

walletRoutes.post('/add', async (req, res) => {
  const amount = readInt(req.body?.amount, 'The amount', 50, 5000);
  requireDemo();
  await transaction(async (db) => {
    await lockCustomer(db, req.user.id);
    if (await walletBalance(db, req.user.id) + amount > MAX_BALANCE) throw new HttpError(409, `A wallet can hold up to ₹${MAX_BALANCE}.`);
    await addEntry(db, req.user.id, amount, 'added');
  });
  notifyOwnPages(req.user.id);
  res.status(204).end();
});

walletRoutes.post('/gold', async (req, res) => {
  const { from } = req.body ?? {};
  if (!['wallet', 'demo'].includes(from)) throw new HttpError(400, 'Choose how you want to pay.');
  if (from === 'demo') requireDemo();
  await transaction(async (db) => {
    const { gold_until: until } = await lockCustomer(db, req.user.id);
    if (until && until.getTime() > Date.now() + RENEW_WITHIN_DAYS * 86_400_000) throw new HttpError(409, 'You are already a Gold member. You can renew in the last two weeks.');
    if (from === 'wallet') {
      if (await walletBalance(db, req.user.id) < GOLD.price) throw new HttpError(409, 'Your wallet does not have enough money.');
      await addEntry(db, req.user.id, -GOLD.price, 'gold');
    }
    await db.query('UPDATE users SET gold_until = greatest(coalesce(gold_until, now()), now()) + make_interval(days => $1) WHERE id = $2', [GOLD.days, req.user.id]);
  });
  notifyOwnPages(req.user.id);
  res.status(204).end();
});
