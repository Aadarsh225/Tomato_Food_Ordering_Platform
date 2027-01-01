import { randomBytes, randomInt } from 'node:crypto';
import { Router } from 'express';
import { requireRole } from './auth.js';
import { query, transaction } from './db.js';
import { HttpError } from './errors.js';
import { readInt, readText, text } from './input.js';
import { createLimiter } from './limiter.js';
import { mailIsSetUp, sendMail } from './mail.js';
import { notifyOwnPages } from './live.js';
import { razorpayIsSetUp } from './payments.js';
import { GOLD } from './pricing.js';
import { INVITE_REWARD, addEntry, lockCustomer, walletBalance } from './wallet.js';
import { toCsv } from './csv.js';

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

// The same words as the Wallet page uses for each kind of entry.
const ENTRY_TEXT = {
  added: 'Money added', order: 'Paid for an order', refund: 'Refund', support: 'Refund from support', gold: 'Tomato Gold',
  welcome: 'Welcome reward', invite: 'A friend you invited ordered', gift_sent: 'Gift card you sent', gift: 'Gift card added', tip: 'Tip after delivery',
  dining: 'Dining bill paid', late: 'Late delivery credit', split_sent: 'Your share of a group order', split: 'A friend paid their group order share',
};
const STATEMENT_COLUMNS = [['date', 'Date (India time)'], ['what', 'What'], ['order_id', 'Order'], ['amount', 'Amount (Rs)'], ['balance', 'Balance after (Rs)']];

/** Every wallet entry, oldest first, with the balance after each, as a spreadsheet file. */
walletRoutes.get('/statement', async (req, res) => {
  const { rows } = await query(
    `SELECT to_char(created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') AS date, kind, order_id, amount,
            sum(amount) OVER (ORDER BY id)::int AS balance
       FROM wallet_entries WHERE user_id = $1 ORDER BY id`,
    [req.user.id],
  );
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', 'attachment; filename="tomato-wallet-statement.csv"');
  // The mark at the start makes Excel read the file as UTF-8.
  res.send(`\uFEFF${toCsv(STATEMENT_COLUMNS, rows.map((r) => ({ ...r, what: ENTRY_TEXT[r.kind] ?? r.kind })))}\r\n`);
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

// Without 0, O, 1, I and L, which are easy to mix up when typed.
const CODE_LETTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const newCode = () => Array.from({ length: 12 }, (_, i) => (i && i % 4 === 0 ? '-' : '') + CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
const wrongCodes = createLimiter(10, 15 * 60_000);

walletRoutes.get('/gift-cards', async (req, res) => {
  const columns = 'g.id, g.amount, g.gold_days, g.recipient_name, g.message, g.redeemed_at, g.created_at';
  const [sent, received] = await Promise.all([
    query(`SELECT ${columns}, g.code, g.recipient_email FROM gift_cards g WHERE g.sender_id = $1 ORDER BY g.id DESC LIMIT 50`, [req.user.id]),
    query(`SELECT ${columns}, split_part(u.name, ' ', 1) AS sender_name FROM gift_cards g JOIN users u ON u.id = g.sender_id WHERE g.redeemed_by = $1 ORDER BY g.redeemed_at DESC LIMIT 50`, [req.user.id]),
  ]);
  res.json({ sent: sent.rows, received: received.rows, gold: { price: GOLD.price, days: GOLD.days, free_delivery_from: GOLD.free_delivery_from }, can_pay_demo: !razorpayIsSetUp(), can_email: mailIsSetUp() });
});

walletRoutes.post('/gift-cards', async (req, res) => {
  const body = req.body ?? {};
  // A Gold card costs what Gold does and gives its days; any other card is money for the wallet.
  const goldDays = body.gold === true ? GOLD.days : null;
  const amount = goldDays ? GOLD.price : readInt(body.amount, 'The amount', 250, 5000);
  const recipientName = readText(body.recipientName, 'their name', 2, 60);
  const email = text(body.recipientEmail).toLowerCase() || null;
  if (email && (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw new HttpError(400, 'Enter a valid email address, or leave it empty.');
  const message = readText(body.message, 'a message', 0, 200);
  if (!['wallet', 'demo'].includes(body.from)) throw new HttpError(400, 'Choose how you want to pay.');
  if (body.from === 'demo') requireDemo();
  const code = newCode();
  await transaction(async (db) => {
    await lockCustomer(db, req.user.id);
    if (body.from === 'wallet') {
      if (await walletBalance(db, req.user.id) < amount) throw new HttpError(409, 'Your wallet does not have enough money.');
      await addEntry(db, req.user.id, -amount, 'gift_sent');
    }
    await db.query('INSERT INTO gift_cards (code, amount, gold_days, sender_id, recipient_name, recipient_email, message) VALUES ($1, $2, $3, $4, $5, $6, $7)', [code, amount, goldDays, req.user.id, recipientName, email, message]);
  });
  notifyOwnPages(req.user.id);
  // The card is bought even if the email fails, since the sender can share the code themselves.
  let emailed = false;
  if (email && mailIsSetUp()) {
    const from = req.user.name.split(' ')[0];
    emailed = await sendMail({
      to: email,
      subject: goldDays ? `${from} gave you ${goldDays} days of Tomato Gold` : `${from} sent you a ₹${amount} Tomato gift card`,
      text: `Hi ${recipientName},\n\n${from} ${goldDays ? `gave you ${goldDays} days of Tomato Gold: free delivery and money off your orders` : `sent you a Tomato gift card worth ₹${amount}`}.${message ? `\n\n"${message}"` : ''}\n\nYour code: ${code}\n\nLog in to Tomato, open Wallet and choose Gift cards to add it.`,
    }).then(() => true, (err) => { console.error('Gift card email failed:', err.message); return false; });
  }
  res.status(201).json({ code, emailed });
});

walletRoutes.post('/gift-cards/redeem', async (req, res) => {
  const key = String(req.user.id);
  if (wrongCodes.isReached(key)) throw new HttpError(429, 'Too many wrong codes. Try again in 15 minutes.');
  const typed = text(req.body?.code).toUpperCase().replace(/[^0-9A-Z]/g, '');
  const code = typed.length === 12 ? typed.match(/.{4}/g).join('-') : '';
  const added = await transaction(async (db) => {
    await lockCustomer(db, req.user.id);
    const { rows: [card] } = await db.query('SELECT id, amount, gold_days, redeemed_by FROM gift_cards WHERE code = $1 FOR UPDATE', [code]);
    if (!card) {
      wrongCodes.add(key);
      throw new HttpError(404, 'That code is not a Tomato gift card. Check it and try again.');
    }
    if (card.redeemed_by) throw new HttpError(409, 'This gift card has already been used.');
    if (!card.gold_days && await walletBalance(db, req.user.id) + card.amount > MAX_BALANCE) throw new HttpError(409, `A wallet can hold up to ₹${MAX_BALANCE}. Spend some first, then add this card.`);
    await db.query('UPDATE gift_cards SET redeemed_by = $1, redeemed_at = now() WHERE id = $2', [req.user.id, card.id]);
    if (card.gold_days) {
      // Added on top of any Gold they already have, so a gift is never lost.
      await db.query('UPDATE users SET gold_until = greatest(coalesce(gold_until, now()), now()) + make_interval(days => $1) WHERE id = $2', [card.gold_days, req.user.id]);
      return { amount: 0, gold_days: card.gold_days };
    }
    await addEntry(db, req.user.id, card.amount, 'gift');
    return { amount: card.amount, gold_days: null };
  });
  notifyOwnPages(req.user.id);
  res.json(added);
});
