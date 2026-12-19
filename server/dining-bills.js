import { Router } from 'express';
import { requireRole } from './auth.js';
import { query, transaction } from './db.js';
import { HttpError } from './errors.js';
import { isId, readInt } from './input.js';
import { notifyOwnPages, notifyUser } from './live.js';
import { razorpayIsSetUp } from './payments.js';
import { IN_HOURS } from './schedule.js';
import { addEntry, lockCustomer, walletBalance } from './wallet.js';

/** Off a bill paid through Tomato at the table. Gold members get the extra on what is left. */
export const DINING = { percent: 10, max_discount: 300, gold_percent: 10, gold_max: 200, min: 100, max: 20_000 };

export function diningBill(amount, isGold) {
  const discount = Math.min(Math.floor((amount * DINING.percent) / 100), DINING.max_discount);
  const goldDiscount = Math.min(Math.floor(((amount - discount) * DINING.gold_percent) / 100), DINING.gold_max);
  return { amount, discount, gold_discount: isGold ? goldDiscount : 0, gold_could_save: isGold ? 0 : goldDiscount, to_pay: amount - discount - (isGold ? goldDiscount : 0) };
}

export const diningBillRoutes = Router();
diningBillRoutes.use(requireRole('customer'));

const isGold = async (db, userId) => (await db.query('SELECT 1 FROM users WHERE id = $1 AND gold_until > now()', [userId])).rows.length > 0;

async function findRestaurant(db, id) {
  const { rows: [r] } = isId(id) ? await db.query(`SELECT r.id, r.name, r.area, r.image, r.owner_id, ${IN_HOURS} AS is_open FROM restaurants r WHERE r.id = $1`, [id]) : { rows: [] };
  if (!r) throw new HttpError(404, 'Restaurant not found.');
  return r;
}

/** What the pay page needs, and the bill for `amount` when it is given. */
diningBillRoutes.get('/quote', async (req, res) => {
  const { owner_id, ...restaurant } = await findRestaurant({ query }, req.query.restaurantId);
  const amount = req.query.amount === undefined ? null : readInt(Number(req.query.amount), 'The bill amount', DINING.min, DINING.max);
  const gold = await isGold({ query }, req.user.id);
  res.json({
    restaurant, dining: DINING, is_gold: gold, can_pay_demo: !razorpayIsSetUp(),
    balance: await walletBalance({ query }, req.user.id), bill: amount === null ? null : diningBill(amount, gold),
  });
});

diningBillRoutes.get('/', async (req, res) => {
  const { rows } = await query(
    `SELECT b.id, b.amount, b.discount, b.gold_discount, b.paid, b.paid_from, b.created_at, r.id AS restaurant_id, r.name AS restaurant_name, r.area AS restaurant_area
     FROM dining_bills b JOIN restaurants r ON r.id = b.restaurant_id WHERE b.customer_id = $1 ORDER BY b.id DESC LIMIT 50`,
    [req.user.id],
  );
  res.json(rows);
});

diningBillRoutes.post('/', async (req, res) => {
  const { restaurantId, from, toPay, requestId } = req.body ?? {};
  const amount = readInt(req.body?.amount, 'The bill amount', DINING.min, DINING.max);
  if (!['wallet', 'demo'].includes(from)) throw new HttpError(400, 'Choose how you want to pay.');
  if (typeof requestId !== 'string' || !/^[a-f0-9]{32}$/.test(requestId)) throw new HttpError(400, 'Refresh the page and try again.');
  // shortcut: with Razorpay set up, only the wallet can pay a bill; add a Razorpay order here before going live.
  if (from === 'demo' && razorpayIsSetUp()) throw new HttpError(409, 'Pay the bill from your wallet.');
  const { bill, restaurant, isNew } = await transaction(async (db) => {
    await lockCustomer(db, req.user.id);
    const select = 'SELECT id, amount, discount, gold_discount, paid, paid_from, created_at FROM dining_bills WHERE customer_id = $1';
    // A repeated click gets the bill already paid, not a second charge.
    const { rows: [paid] } = await db.query(`${select} AND request_id = $2`, [req.user.id, requestId]);
    const r = await findRestaurant(db, restaurantId);
    if (paid) return { bill: paid, restaurant: r, isNew: false };
    if (!r.is_open) throw new HttpError(409, `${r.name} is closed now. Pay the staff directly.`);
    const worked = diningBill(amount, await isGold(db, req.user.id));
    if (worked.to_pay !== toPay) throw new HttpError(409, `The amount to pay has changed to ₹${worked.to_pay}. Check it and pay again.`);
    if (from === 'wallet') {
      if (await walletBalance(db, req.user.id) < worked.to_pay) throw new HttpError(409, 'Your wallet does not have enough money.');
      await addEntry(db, req.user.id, -worked.to_pay, 'dining');
    }
    const { rows: [saved] } = await db.query(
      `INSERT INTO dining_bills (customer_id, restaurant_id, amount, discount, gold_discount, paid, paid_from, request_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id, amount, discount, gold_discount, paid, paid_from, created_at`,
      [req.user.id, r.id, amount, worked.discount, worked.gold_discount, worked.to_pay, from, requestId],
    );
    return { bill: saved, restaurant: r, isNew: true };
  });
  if (isNew) {
    notifyOwnPages(req.user.id);
    if (restaurant.owner_id) notifyUser(restaurant.owner_id, { title: `Bill #${bill.id} paid: ₹${bill.amount}`, body: `${req.user.name.split(' ')[0]} paid at the table through Tomato.`, url: '/kitchen/bills' });
  }
  res.status(isNew ? 201 : 200).json({ ...bill, restaurant_id: restaurant.id, restaurant_name: restaurant.name });
});

/** The restaurant's bills paid through Tomato. Customers are shown by first name only. */
export async function kitchenBills(req, res) {
  const [bills, today] = await Promise.all([
    query(
      `SELECT b.id, b.amount, b.discount, b.created_at, split_part(u.name, ' ', 1) AS customer_name
       FROM dining_bills b JOIN users u ON u.id = b.customer_id WHERE b.restaurant_id = $1 ORDER BY b.id DESC LIMIT 100`,
      [req.restaurant.id],
    ),
    query(
      `SELECT count(*)::int AS bills, coalesce(sum(amount - discount), 0)::int AS takings FROM dining_bills
       WHERE restaurant_id = $1 AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date`,
      [req.restaurant.id],
    ),
  ]);
  res.json({ bills: bills.rows, today: today.rows[0], percent: DINING.percent });
}
