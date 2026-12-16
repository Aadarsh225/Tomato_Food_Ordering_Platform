import { randomInt } from 'node:crypto';
import { Router } from 'express';
import { requireRole } from './auth.js';
import { pool, query, transaction } from './db.js';
import { HttpError } from './errors.js';
import { isId, text } from './input.js';
import { priceCart } from './pricing.js';

export const orderRoutes = Router();

// Open to visitors, so they can see the bill before logging in.
orderRoutes.post('/quote', async (req, res) => res.json(await priceCart(pool, req.body)));

orderRoutes.get('/coupons', async (req, res) => {
  const { rows } = await query('SELECT code, description FROM coupons WHERE is_active ORDER BY min_order, code');
  res.json(rows);
});

orderRoutes.use(requireRole('customer'));

orderRoutes.post('/', async (req, res) => {
  const { addressId, paymentMethod, requestId, total } = req.body ?? {};
  const note = text(req.body?.note);
  if (!/^[a-f0-9]{32}$/.test(requestId)) throw new HttpError(400, 'Refresh the page and try again.');
  if (!['cod', 'online'].includes(paymentMethod)) throw new HttpError(400, 'Choose how you want to pay.');
  if (note.length > 200) throw new HttpError(400, 'Keep the note under 200 characters.');

  const findExisting = async (db) => {
    const { rows } = await db.query('SELECT id FROM orders WHERE customer_id = $1 AND request_id = $2', [req.user.id, requestId]);
    return rows[0]?.id;
  };

  const id = await transaction(async (db) => {
    const existing = await findExisting(db);
    if (existing) return existing;

    const { rows: [address] } = isId(addressId)
      ? await db.query('SELECT label, line, area FROM addresses WHERE id = $1 AND user_id = $2', [addressId, req.user.id])
      : { rows: [] };
    if (!address) throw new HttpError(400, 'Choose a delivery address.');

    const bill = await priceCart(db, req.body);
    if (!bill.restaurant.is_open) throw new HttpError(409, `${bill.restaurant.name} is closed right now.`);
    if (bill.unavailable.length) throw new HttpError(409, 'Some dishes are sold out. Remove them from your cart to continue.');
    if (bill.coupon_error) throw new HttpError(409, bill.coupon_error);
    if (bill.total !== total) throw new HttpError(409, `The total has changed to ₹${bill.total}. Check the bill and order again.`);

    // Online payment is simulated: no money moves, and the order is simply marked paid.
    const { rows: [order] } = await db.query(
      `INSERT INTO orders (customer_id, restaurant_id, address, area, note, payment_method, payment_status,
         subtotal, discount, delivery_fee, tax, total, coupon_code, delivery_code, request_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       ON CONFLICT (customer_id, request_id) DO NOTHING RETURNING id`,
      [req.user.id, bill.restaurant.id, address.line, address.area, note, paymentMethod, paymentMethod === 'online' ? 'paid' : 'pending',
        bill.subtotal, bill.discount, bill.delivery_fee, bill.tax, bill.total, bill.coupon_code,
        String(randomInt(10_000)).padStart(4, '0'), requestId],
    );
    if (!order) return findExisting(db);

    for (const line of bill.lines) {
      await db.query(
        'INSERT INTO order_items (order_id, menu_item_id, name, price, quantity, is_veg) VALUES ($1, $2, $3, $4, $5, $6)',
        [order.id, line.id, line.name, line.price, line.quantity, line.is_veg],
      );
    }
    await db.query("INSERT INTO order_events (order_id, status, message) VALUES ($1, 'placed', 'Order placed')", [order.id]);
    return order.id;
  });
  res.status(201).json({ id });
});

const orderSelect = `
  SELECT o.id, o.status, o.address, o.area, o.note, o.payment_method, o.payment_status, o.subtotal, o.discount,
    o.delivery_fee, o.tax, o.total, o.coupon_code, o.delivery_code, o.cancel_reason, o.created_at, o.restaurant_id,
    r.name AS restaurant_name, r.image AS restaurant_image, r.eta_minutes,
    a.name AS agent_name, CASE WHEN o.status NOT IN ('delivered', 'cancelled') THEN a.phone END AS agent_phone,
    (SELECT json_agg(json_build_object('id', i.id, 'name', i.name, 'price', i.price, 'quantity', i.quantity, 'is_veg', i.is_veg) ORDER BY i.id)
     FROM order_items i WHERE i.order_id = o.id) AS items
  FROM orders o JOIN restaurants r ON r.id = o.restaurant_id LEFT JOIN users a ON a.id = o.agent_id
  WHERE o.customer_id = $1`;

orderRoutes.get('/', async (req, res) => {
  const { rows } = await query(`${orderSelect} ORDER BY o.id DESC LIMIT 100`, [req.user.id]);
  res.json(rows);
});

orderRoutes.get('/:id', async (req, res) => {
  const { rows } = isId(req.params.id) ? await query(`${orderSelect} AND o.id = $2`, [req.user.id, req.params.id]) : { rows: [] };
  if (!rows[0]) throw new HttpError(404, 'Order not found.');
  res.json(rows[0]);
});
