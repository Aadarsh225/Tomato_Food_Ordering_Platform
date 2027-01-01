import { query } from './db.js';
import { notifyUser } from './live.js';
import { REJECT_REASONS } from './order-actions.js';

const bookedFor = (time) => `, booked for ${time.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', hour: 'numeric', minute: '2-digit' })}`;
const customerTitles = {
  confirmed: 'Your order is confirmed', preparing: 'Your food is being prepared', picked_up: 'Your order is on the way',
  delivered: 'Your order was delivered', cancelled: 'Your order was cancelled',
};

export async function tellAdmins(note) {
  const { rows } = await query("SELECT id FROM users WHERE role = 'admin'");
  for (const admin of rows) notifyUser(admin.id, note);
}

/** Tells the customers who saved a dish that it got cheaper. Call after saveDish, with what it returned. */
/** Tells customers who asked that a sold-out dish is back. */
export function tellBackInStock(back) {
  for (const id of back?.users ?? []) notifyUser(id, { title: `${back.name} is back`, body: `You can order it again from ${back.restaurant}.`, url: `/restaurants/${back.restaurantId}` });
}

export function tellPriceDrop(drop) {
  for (const id of drop?.fans ?? []) {
    notifyUser(id, { title: `${drop.name} is now ₹${drop.now}`, body: `It was ₹${drop.was} at ${drop.restaurant}. You saved it as a favourite dish.`, url: `/restaurants/${drop.restaurantId}` });
  }
}

/** The owner and active staff of a restaurant, to tell about orders and bookings. */
export async function kitchenPeople(restaurantId) {
  const { rows } = await query(
    `SELECT owner_id AS id FROM restaurants WHERE id = $1 AND owner_id IS NOT NULL
     UNION SELECT id FROM users WHERE restaurant_id = $1 AND status = 'active'`,
    [restaurantId],
  );
  return rows.map((r) => r.id);
}

/** The restaurant's owner and staff, or every admin when it has no login. */
async function tellKitchen(order, title, body) {
  if (!order.owner_id) return tellAdmins({ title, body, url: '/admin' });
  for (const id of await kitchenPeople(order.restaurant_id)) notifyUser(id, { title, body, url: '/kitchen' });
}

const findOrders = async (ids) => {
  const { rows } = await query(
    `SELECT o.id, o.restaurant_id, o.customer_id, o.agent_id, o.offered_to, o.scheduled_for, o.subtotal, o.cancel_reason, r.name AS restaurant_name, r.owner_id,
       EXISTS (SELECT 1 FROM order_events e WHERE e.order_id = o.id AND e.status = 'placed') AS was_placed
     FROM orders o JOIN restaurants r ON r.id = o.restaurant_id WHERE o.id = ANY($1)`,
    [ids],
  );
  return new Map(rows.map((order) => [order.id, order]));
};

/** A booked order can be started: the kitchen starts it, and the customer knows it is coming. */
export async function tellOrdersDue(ids) {
  for (const order of (await findOrders(ids)).values()) {
    await tellKitchen(order, `Time to start order #${order.id}`, `${order.restaurant_name}${bookedFor(order.scheduled_for)}`);
    notifyUser(order.customer_id, { title: 'Your booked order is starting', body: `${order.restaurant_name}${bookedFor(order.scheduled_for)}`, url: `/orders/${order.id}` });
  }
}

/** Tells people about order changes and delivery offers they have not been told about yet. Each is claimed once, even after a restart. */
export async function sendNotifications() {
  const { rows: events } = await query('UPDATE order_events SET notified = TRUE WHERE NOT notified RETURNING id, order_id, status');
  const { rows: offers } = await query('UPDATE orders SET offer_told = offered_to WHERE offer_told IS DISTINCT FROM offered_to RETURNING id');
  if (!events.length && !offers.length) return;
  const orders = await findOrders([...events.map((e) => e.order_id), ...offers.map((o) => o.id)]);

  const latest = new Map();
  for (const { order_id: id, status } of events.sort((a, b) => a.id - b.id)) {
    const order = orders.get(id);
    if (!order) continue;
    const byCustomer = order.cancel_reason === 'Cancelled by the customer';
    if (status === 'placed') await tellKitchen(order, `New order #${id}`, `${order.restaurant_name}, ₹${order.subtotal}${order.scheduled_for ? bookedFor(order.scheduled_for) : ''}`);
    if (status === 'cancelled' && order.was_placed && !REJECT_REASONS.includes(order.cancel_reason)) await tellKitchen(order, `Order #${id} was cancelled`, order.cancel_reason);
    if (order.agent_id && ['ready', 'cancelled'].includes(status)) {
      notifyUser(order.agent_id, { title: status === 'ready' ? 'The food is ready to pick up' : 'Your delivery was cancelled', body: `${order.restaurant_name}, order #${id}`, url: '/agent' });
    }
    if (customerTitles[status] && !(status === 'cancelled' && byCustomer)) latest.set(id, status);
  }
  // Accepting an order confirms it and starts cooking at once; the customer hears only the latest.
  for (const [id, status] of latest) {
    const order = orders.get(id);
    notifyUser(order.customer_id, { title: customerTitles[status], body: status === 'cancelled' ? order.cancel_reason : order.restaurant_name, url: `/orders/${id}` });
  }
  for (const { id } of offers) {
    const order = orders.get(id);
    if (order?.offered_to) notifyUser(order.offered_to, { title: 'New delivery offer', body: order.restaurant_name, url: '/agent' });
  }
}
