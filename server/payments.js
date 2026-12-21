import { createHmac, timingSafeEqual } from 'node:crypto';
import { query, transaction } from './db.js';
import { HttpError } from './errors.js';
import { text } from './input.js';
import { notifyChange } from './live.js';
import { addEvent, cancelOrder, lockOrder } from './order-actions.js';

const PAY_WITHIN_MINUTES = 15;
const CHECK_EVERY_MS = 15_000;

// Read when used, because tests set these after loading the app.
const keyId = () => process.env.RAZORPAY_KEY_ID;
const secret = () => process.env.RAZORPAY_KEY_SECRET;
/** Without keys, online payment is a demo and no money moves. */
export const razorpayIsSetUp = () => Boolean(keyId() && secret());
export const paymentOptions = () => ({ online: razorpayIsSetUp() ? 'razorpay' : 'demo', isTest: Boolean(keyId()?.startsWith('rzp_test_')) });

async function razorpay(method, path, body) {
  let res;
  try {
    res = await fetch(`${process.env.RAZORPAY_API || 'https://api.razorpay.com/v1'}${path}`, {
      method,
      headers: { Authorization: `Basic ${Buffer.from(`${keyId()}:${secret()}`).toString('base64')}`, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const data = await res.json();
    if (res.ok) return data;
    throw new Error(data.error?.description ?? `status ${res.status}`);
  } catch (err) {
    console.error(`Razorpay ${method} ${path} failed:`, err.message);
    throw new HttpError(502, 'The payment service is not answering. Please try again in a minute.');
  }
}

/** Places an order that was waiting for its payment. The restaurant's clock starts now. */
async function placePaid(db, orderId, paymentId) {
  // An order paid for later keeps the same promise, counted from when it reaches the kitchen.
  await db.query(`UPDATE orders SET status = 'placed', payment_status = 'paid', gateway_payment_id = $1, created_at = now(),
    promised_by = CASE WHEN scheduled_for IS NULL THEN promised_by + (now() - created_at) ELSE promised_by END WHERE id = $2`, [paymentId, orderId]);
  await addEvent(db, orderId, 'placed', 'Order placed');
}

/** Takes the money for a payment the customer approved, then places the order. Safe to repeat. */
async function acceptPayment(order, payment) {
  const matches = payment.order_id === order.gateway_order_id && payment.amount === order.total * 100 && payment.currency === 'INR';
  if (!matches) throw new HttpError(409, 'This payment does not match the order.');
  // Razorpay only reserves the money until it is captured, unless the account captures automatically.
  if (payment.status === 'authorized') await razorpay('POST', `/payments/${payment.id}/capture`, { amount: payment.amount, currency: 'INR' });
  else if (payment.status !== 'captured') throw new HttpError(409, 'The payment did not go through. Please try again.');

  await transaction(async (db) => {
    const { status, gateway_payment_id: known } = await lockOrder(db, order.id);
    if (known) return;
    if (status === 'awaiting_payment') {
      await placePaid(db, order.id, payment.id);
    } else {
      // Cancelled while the customer was paying, so the money goes back.
      await db.query("UPDATE orders SET payment_status = 'refund_due', gateway_payment_id = $1 WHERE id = $2", [payment.id, order.id]);
    }
  });
  notifyChange(order.customer_id);
}

/** Finds a payment this app was not told about, for example because the customer's tab closed. */
async function findPayment(order) {
  const { items } = await razorpay('GET', `/orders/${order.gateway_order_id}/payments`);
  return items.find((p) => p.status === 'captured' || p.status === 'authorized');
}

/** What the browser needs to open Razorpay's payment window, or { paid: true } if the order is already paid. */
export async function openPayment(order, user) {
  if (order.gateway !== 'razorpay' || order.status !== 'awaiting_payment') throw new HttpError(409, 'This order is not waiting for a payment.');
  const seconds = Math.floor((new Date(order.created_at).getTime() - Date.now()) / 1000) + PAY_WITHIN_MINUTES * 60 - 60;
  if (order.gateway_order_id) {
    const payment = await findPayment(order);
    if (payment) {
      await acceptPayment(order, payment);
      return { paid: true };
    }
  }
  if (seconds < 30) throw new HttpError(409, 'The time to pay has run out. Please order again.');
  let gatewayOrderId = order.gateway_order_id;
  if (!gatewayOrderId) {
    const created = await razorpay('POST', '/orders', { amount: order.total * 100, currency: 'INR', receipt: `order-${order.id}` });
    // Two open tabs must end up with the same one, so the order cannot be paid twice.
    const { rows } = await query('UPDATE orders SET gateway_order_id = coalesce(gateway_order_id, $1) WHERE id = $2 RETURNING gateway_order_id', [created.id, order.id]);
    gatewayOrderId = rows[0].gateway_order_id;
  }
  return { key: keyId(), order_id: gatewayOrderId, amount: order.total * 100, currency: 'INR', timeout: seconds, prefill: { name: user.name, email: user.email, contact: `+91${user.phone}` } };
}

/** Marks a demo order paid. No money moves, so this is refused once real payments are set up. */
async function payDemo(order) {
  if (razorpayIsSetUp()) throw new HttpError(409, 'Demo payments are turned off. Please order again.');
  await transaction(async (db) => {
    const { status, payment_status: payment } = await lockOrder(db, order.id);
    if (payment === 'paid') return;
    if (status !== 'awaiting_payment') throw new HttpError(409, 'This order is not waiting for a payment.');
    await placePaid(db, order.id, null);
  });
  notifyChange(order.customer_id);
}

/** Checks the signature Razorpay gave the browser, which only someone with the secret key could make. */
export async function confirmPayment(order, body) {
  if (order.gateway === 'demo') return payDemo(order);
  const paymentId = text(body?.paymentId);
  const signature = text(body?.signature);
  if (!order.gateway_order_id || !/^pay_\w{1,40}$/.test(paymentId) || !/^[a-f0-9]{64}$/.test(signature)) throw new HttpError(400, 'The payment could not be checked.');
  const expected = createHmac('sha256', secret()).update(`${order.gateway_order_id}|${paymentId}`).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) throw new HttpError(400, 'The payment could not be checked.');
  await acceptPayment(order, await razorpay('GET', `/payments/${paymentId}`));
}

async function cancelUnpaid(order) {
  // shortcut: a bank that approves later than this is missed, add Razorpay webhooks once the site has a public address.
  const payment = order.gateway_order_id && await findPayment(order);
  if (payment) return acceptPayment(order, payment);
  await transaction(async (db) => {
    const { status } = await lockOrder(db, order.id);
    if (status === 'awaiting_payment') await cancelOrder(db, order.id, 'The payment was not completed in time');
  });
  notifyChange(order.customer_id);
}

async function sendRefund(order) {
  // Asked first, so a refund that worked but was not saved here is not sent again.
  const payment = await razorpay('GET', `/payments/${order.gateway_payment_id}`);
  if (!payment.amount_refunded) await razorpay('POST', `/payments/${order.gateway_payment_id}/refund`, { amount: order.total * 100 });
  await query("UPDATE orders SET payment_status = 'refunded' WHERE id = $1", [order.id]);
  notifyChange(order.customer_id);
}

/** Finishes or cancels old unpaid orders and sends refunds. What fails is tried again next time. */
export async function checkPayments() {
  // Without keys, Razorpay's orders wait, because it cannot be asked whether they were paid.
  const { rows: unpaid } = await query(
    "SELECT * FROM orders WHERE status = 'awaiting_payment' AND (gateway = 'demo' OR $2) AND created_at < now() - make_interval(mins => $1) ORDER BY id",
    [PAY_WITHIN_MINUTES, razorpayIsSetUp()],
  );
  const { rows: refunds } = await query("SELECT * FROM orders WHERE payment_status = 'refund_due' AND $1 ORDER BY id", [razorpayIsSetUp()]);
  for (const [orders, step] of [[unpaid, cancelUnpaid], [refunds, sendRefund]]) {
    for (const order of orders) {
      try { await step(order); } catch (err) { console.error(`Could not finish the payment of order ${order.id}:`, err.message); }
    }
  }
}

export async function startPayments() {
  try { await checkPayments(); } catch (err) { console.error('Could not check payments:', err.message); }
  setTimeout(startPayments, CHECK_EVERY_MS).unref();
}
