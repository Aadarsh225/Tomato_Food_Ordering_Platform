import { Check } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import TrackMap from '../TrackMap.jsx';
import { Bill, CallLink, VegMark, clock, formatSlot, formatTime, instructionsText, leaveAtDoor, paymentMethod, paymentState, statusLabels } from '../Bits.jsx';
import Chat from '../Chat.jsx';
import { useCart } from '../cart.jsx';
import { MINUTES_PER_KM, kmLeft } from '../geo.js';
import Heading from '../Heading.jsx';
import { useAction, useLoad, useNow } from '../hooks.js';
import Pay from '../Pay.jsx';
import { useAgentPosition } from '../live.jsx';
import { ReviewBody, ReviewForm, Stars } from '../Ratings.jsx';

/** Puts a past order's dishes back in the cart at today's prices. */
export function OrderAgain({ order }) {
  const { cart, replace } = useCart();
  const navigate = useNavigate();
  const { busy, error, run } = useAction();
  const again = () => run(async () => {
    const { restaurant, items, missing } = await api(`/orders/${order.id}/again`);
    if (!items.length) throw new Error('None of these dishes are available right now.');
    if (cart.items.length && !confirm(`Replace what is in your cart with this order from ${restaurant.name}?`)) return;
    replace(restaurant, items);
    navigate('/cart', { state: { missing } });
  });
  return (
    <>
      <button className="button secondary" disabled={busy} aria-label={`Order again from ${order.restaurant_name}, order ${order.id}`} onClick={again}>Order again</button>
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}

export function OrderList() {
  const { data: orders, error } = useLoad('/orders');
  return (
    <>
      <Heading>Your orders</Heading>
      {error && <p className="error" role="alert">{error}</p>}
      {!orders && !error && <p role="status">Loading orders…</p>}
      {orders?.length === 0 && <><p>You have not ordered anything yet.</p><Link className="button" to="/">Browse restaurants</Link></>}
      <ul className="orders">
        {orders?.map((o) => (
          <li key={o.id}>
            <Link to={`/orders/${o.id}`}>
              <img src={o.restaurant_image} alt="" width="640" height="480" />
              <div className="grow">
                <h2>{o.restaurant_name}</h2>
                <p>{o.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</p>
                <p>{formatTime(o.created_at)}{o.scheduled_for && `, booked for ${formatSlot(o.scheduled_for)}`}</p>
              </div>
              <div className="order-side">
                <strong>{statusLabels[o.status]}</strong><span>₹{o.total + o.wallet_used}</span>
                {o.status === 'delivered' && !o.review && <span className="nudge">Rate this order</span>}
              </div>
            </Link>
            {['delivered', 'cancelled'].includes(o.status) && <OrderAgain order={o} />}
          </li>
        ))}
      </ul>
    </>
  );
}

const steps = ['placed', 'confirmed', 'preparing', 'ready', 'picked_up', 'delivered'];

function Tracker({ order }) {
  const times = new Map(order.events.map((e) => [e.status, e.created_at]));
  const current = steps.indexOf(order.status);
  return (
    <ol className="tracker">
      {steps.map((step, i) => (
        <li key={step} className={i <= current ? 'done' : ''} aria-current={i === current ? 'step' : undefined}>
          <span className="dot" aria-hidden>{i <= current && <Check size={14} strokeWidth={3} />}</span>
          <span className="grow">{statusLabels[step]}</span>
          {times.has(step) && <time dateTime={times.get(step)}>{clock(times.get(step))}</time>}
        </li>
      ))}
    </ol>
  );
}

const STALE_AFTER = 90_000;
const HANDOVER_MINUTES = 5;

/** When the food should arrive. The kitchen's own cooking time is better than the restaurant's usual one. */
function dueAt(order) {
  const booked = order.scheduled_for ? new Date(order.scheduled_for).getTime() : 0;
  if (!order.ready_by) return booked || new Date(order.created_at).getTime() + order.eta_minutes * 60_000;
  // Roads are longer than the straight line. Without pins, assume a typical trip.
  const rideMinutes = (order.distance_km ?? 3) * 1.3 * MINUTES_PER_KM;
  return Math.max(booked, new Date(order.ready_by).getTime() + (HANDOVER_MINUTES + rideMinutes) * 60_000);
}

function arrivalText(order, agent, now) {
  if (order.status === 'picked_up' && order.tracking && agent) {
    const km = kmLeft(order.tracking, agent);
    const minutes = Math.ceil(km * MINUTES_PER_KM);
    const text = km < 0.15 ? `${order.agent_name} is almost there.` : `Arriving in about ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
    return now - new Date(agent.at) > STALE_AFTER ? `${text}${km < 0.15 ? '' : '.'} Location last updated at ${clock(agent.at)}.` : text;
  }
  const due = dueAt(order);
  if (order.scheduled_for && order.status === 'placed' && now < due) return `Booked for ${formatSlot(due)}`;
  return now < due ? `Expected around ${clock(due)}` : 'This is taking longer than usual. Thanks for waiting.';
}

export function OrderDetails() {
  const { id } = useParams();
  const justOrdered = Boolean(useLocation().state?.ordered);
  const { data: o, error, reload } = useLoad(`/orders/${encodeURIComponent(id)}`);
  const agent = useAgentPosition(o?.id, o?.agent_name, o?.tracking?.agent);
  const now = useNow();
  const [cancelling, setCancelling] = useState(false);
  const [actionError, setActionError] = useState('');

  if (!o) {
    return error
      ? <div className="notice"><p className="error" role="alert">{error}</p><Link to="/orders">See your orders</Link></div>
      : <p className="notice" role="status">Loading order…</p>;
  }

  async function cancel() {
    if (!confirm('Cancel this order?')) return;
    setCancelling(true);
    setActionError('');
    try { await api(`/orders/${o.id}/cancel`, { method: 'POST' }); } catch (err) { setActionError(err.message); }
    await reload();
    setCancelling(false);
  }

  const unpaid = o.status === 'awaiting_payment';
  const toWallet = o.wallet_used + (o.payment_status === 'refunded' && o.gateway !== 'razorpay' ? o.total : 0);
  const active = !unpaid && !['delivered', 'cancelled'].includes(o.status);
  return (
    <>
      <Heading aria-live="polite">{statusLabels[o.status]}</Heading>
      {(actionError || error) && <p className="error" role="alert">{actionError || error}</p>}
      <div className="split">
        <section>
          {active && <p className="arrival">{arrivalText(o, agent, now)}</p>}
          {active && o.tracking && <TrackMap tracking={o.tracking} agent={agent} />}
          {o.status === 'cancelled'
            ? <p>{o.cancel_reason}{/[.!?]$/.test(o.cancel_reason) ? '' : '.'}{o.payment_status === 'refunded' && o.gateway === 'razorpay' && ' Your payment has been refunded. Banks can take 5 to 7 days to show it.'}{o.payment_status === 'refund_due' && ' Your payment is being refunded.'}{toWallet > 0 && <> ₹{toWallet} is back in your <Link to="/wallet">wallet</Link>.</>}</p>
            : !unpaid && <Tracker order={o} />}
          {unpaid && <Pay key={o.id} order={o} startNow={justOrdered} reload={reload} />}
          {(o.status === 'placed' || unpaid) && <p><button className="button secondary" disabled={cancelling} onClick={cancel}>Cancel order</button></p>}
          {active && o.agent_name && <Chat key={o.agent_name} orderId={o.id} name={o.agent_name} unread={o.unread} />}
          {active && (
            <div className="code">
              {!leaveAtDoor(o) && <><p>Delivery code</p><strong>{o.delivery_code}</strong></>}
              <p>{leaveAtDoor(o) ? 'The agent will leave the food at your door, so no code is needed.'
                : o.recipient_name ? `Share this code with ${o.recipient_name}. They give it to the agent once they have the food.`
                  : 'Give this code to the delivery agent only when you have your food.'}</p>
            </div>
          )}
          {['delivered', 'cancelled'].includes(o.status) && <p><OrderAgain order={o} /></p>}
          {!unpaid && <p className="order-links">{o.status === 'delivered' && <Link to={`/orders/${o.id}/invoice`}>See the invoice</Link>}<Link to={`/orders/${o.id}/help`}>Get help with this order</Link></p>}
          {o.status === 'delivered' && !o.review && <ReviewForm order={o} onSaved={reload} />}
          {o.review && (
            <div className="your-review">
              <h2>Your rating</h2>
              <p><Stars value={o.review.rating} /> Food</p>
              {o.review.agent_rating && <p><Stars value={o.review.agent_rating} /> Delivery</p>}
              <ReviewBody review={o.review} from={o.restaurant_name} />
            </div>
          )}
          <dl className="details">
            <dt>Order</dt><dd>#{o.id}, {formatTime(o.created_at)}</dd>
            {o.scheduled_for && <><dt>Booked for</dt><dd>{formatSlot(o.scheduled_for)}</dd></>}
            <dt>Deliver to</dt><dd>{o.recipient_name && <>{o.recipient_name}, {o.recipient_phone}<br /></>}{o.address}, {o.area}{o.directions && <><br />{o.directions}</>}</dd>
            {o.instructions.length > 0 && <><dt>Instructions</dt><dd>{instructionsText(o.instructions)}</dd></>}
            <dt>Payment</dt><dd>{paymentMethod(o)}{paymentState[o.payment_status] && `, ${paymentState[o.payment_status]}`}</dd>
            {o.agent_name && <><dt>Delivery agent</dt><dd>{o.agent_name}{o.agent_phone && <><br /><CallLink who={o.agent_name} phone={o.agent_phone} /></>}</dd></>}
            {o.note && <><dt>Note</dt><dd>{o.note}</dd></>}
          </dl>
        </section>
        <aside className="panel">
          <h2><Link to={`/restaurants/${o.restaurant_id}`}>{o.restaurant_name}</Link></h2>
          <ul className="lines">
            {o.items.map((i) => <li key={i.id}><VegMark isVeg={i.is_veg} /><span className="grow">{i.quantity} × {i.name}</span><span className="amount">₹{i.price * i.quantity}</span></li>)}
          </ul>
          <Bill bill={o} />
        </aside>
      </div>
    </>
  );
}
