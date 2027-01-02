import { Check, Share2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import TrackMap from '../TrackMap.jsx';
import { Bill, CallLink, VegMark, clock, formatSlot, formatTime, instructionsText, leaveAtDoor, paymentMethod, paymentState, statusLabels } from '../Bits.jsx';
import Chat from '../Chat.jsx';
import DemoPay from '../DemoPay.jsx';
import { useCart } from '../cart.jsx';
import { kmLeft, rideMinutesPerKm } from '../geo.js';
import Heading from '../Heading.jsx';
import { useAction, useLoad, useNow } from '../hooks.js';
import Pay from '../Pay.jsx';
import { useAgentPosition } from '../live.jsx';
import { ReviewBody, ReviewForm, StarInput, Stars } from '../Ratings.jsx';
import { translate as t } from '../lang.jsx';

/** Puts a past order's dishes back in the cart at today's prices. */
export function OrderAgain({ order }) {
  const { cart, replace } = useCart();
  const navigate = useNavigate();
  const { busy, error, run } = useAction();
  const again = () => run(async () => {
    const { restaurant, items, missing, dearer } = await api(`/orders/${order.id}/again`);
    if (!items.length) throw new Error('None of these dishes are available right now.');
    if (cart.items.length && !confirm(`Replace what is in your cart with this order from ${restaurant.name}?`)) return;
    replace(restaurant, items);
    navigate('/cart', { state: { missing, dearer } });
  });
  return (
    <>
      <button className="button secondary" disabled={busy} aria-label={`Order again from ${order.restaurant_name}, order ${order.id}`} onClick={again}>Order again</button>
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}

export function OrderList() {
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 250);
    return () => clearTimeout(timer);
  }, [text]);
  const { data: orders, error } = useLoad(q ? `/orders?q=${encodeURIComponent(q)}` : '/orders');
  const [hasOrders, setHasOrders] = useState(false);
  useEffect(() => { if (orders?.length) setHasOrders(true); }, [orders]);
  return (
    <>
      <Heading>{t('Your orders')}</Heading>
      {(hasOrders || q) && (
        <label className="field order-search"><span>Find an order by restaurant, dish or number</span>
          <input type="search" maxLength={60} value={text} placeholder="For example, biryani or #12" onChange={(e) => setText(e.target.value)} />
        </label>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {!orders && !error && <p role="status">Loading orders…</p>}
      {orders?.length === 0 && (q
        ? <p>No orders match “{q}”.</p>
        : <><p>You have not ordered anything yet.</p><Link className="button" to="/">Browse restaurants</Link></>)}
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
                <strong>{t(statusLabels[o.status])}</strong><span>₹{o.total + o.wallet_used}</span>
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

const TIPS = [20, 30, 50, 100];

/** A thank-you tip for the delivery agent, added after the food has arrived. */
function TipForm({ order, onDone }) {
  const [amount, setAmount] = useState(TIPS[1]);
  const [paying, setPaying] = useState(false);
  const { busy, error, run } = useAction();
  const tip = (from) => api(`/orders/${order.id}/tip`, { method: 'POST', body: { amount, from } }).then(onDone);
  return (
    <section className="tip-form" aria-labelledby="tip-title">
      <h2 id="tip-title">Thank {order.agent_name} with a tip</h2>
      <p>The whole tip goes to your delivery agent.</p>
      <div className="filters" role="group" aria-label="Tip amount">
        {TIPS.map((t) => <button type="button" key={t} className="chip" aria-pressed={t === amount} onClick={() => setAmount(t)}>₹{t}</button>)}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <p className="actions">
        <button className="button" disabled={busy} onClick={() => run(() => tip('wallet'))}>Pay ₹{amount} from wallet</button>
        {order.can_pay_demo && <button className="button secondary" disabled={busy} onClick={() => setPaying(true)}>Pay ₹{amount} another way</button>}
      </p>
      {paying && <DemoPay amount={amount} what={`Tip for ${order.agent_name}`} onPay={() => tip('demo')} onClose={() => setPaying(false)} />}
    </section>
  );
}

const steps = ['placed', 'confirmed', 'preparing', 'ready', 'picked_up', 'delivered'];
// A takeaway order is never on the way; the customer collects it.
const stepsOf = (order) => (order.pickup ? steps.filter((s) => s !== 'picked_up') : steps);
const statusOf = (order, status = order.status) => t(order.pickup && status === 'delivered' ? 'Collected' : statusLabels[status]);

function Tracker({ order }) {
  const times = new Map(order.events.map((e) => [e.status, e.created_at]));
  const current = stepsOf(order).indexOf(order.status);
  return (
    <ol className="tracker">
      {stepsOf(order).map((step, i) => (
        <li key={step} className={i <= current ? 'done' : ''} aria-current={i === current ? 'step' : undefined}>
          <span className="dot" aria-hidden>{i <= current && <Check size={14} strokeWidth={3} />}</span>
          <span className="grow">{statusOf(order, step)}</span>
          {times.has(step) && <time dateTime={times.get(step)}>{clock(times.get(step))}</time>}
        </li>
      ))}
    </ol>
  );
}

const STALE_AFTER = 90_000;
const HANDOVER_MINUTES = 5;

/** When the food should arrive. The kitchen's own cooking time is better than the restaurant's usual one. */
export function dueAt(order) {
  const booked = order.scheduled_for ? new Date(order.scheduled_for).getTime() : 0;
  if (!order.ready_by) return booked || new Date(order.created_at).getTime() + (order.eta_minutes + stopMinutes(order)) * 60_000;
  // Roads are longer than the straight line. Without pins, assume a typical trip.
  const rideMinutes = (order.distance_km ?? 3) * 1.3 * rideMinutesPerKm(order.agent_vehicle);
  return Math.max(booked, new Date(order.ready_by).getTime() + (HANDOVER_MINUTES + rideMinutes + stopMinutes(order)) * 60_000);
}

/** The extra time while the agent first delivers another order on the same trip: one more handover, and the way round. */
const stopMinutes = (order) => (order.stop_before ? HANDOVER_MINUTES + (order.trip_extra_km ?? 0) * 1.3 * rideMinutesPerKm(order.agent_vehicle) : 0);

function arrivalText(order, agent, now) {
  if (order.pickup) {
    if (order.status === 'ready') return 'Your food is ready. Show your code at the counter.';
    return order.ready_by ? `Ready to collect around ${clock(order.ready_by)}` : 'Waiting for the restaurant to accept your order';
  }
  if (order.status === 'picked_up' && order.tracking && agent) {
    const km = kmLeft(order.tracking, agent);
    const minutes = Math.ceil(km * rideMinutesPerKm(order.agent_vehicle) + stopMinutes(order));
    const text = km < 0.15 && !order.stop_before ? `${order.agent_name} is almost there.` : `Arriving in about ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
    return now - new Date(agent.at) > STALE_AFTER ? `${text}${km < 0.15 ? '' : '.'} Location last updated at ${clock(agent.at)}.` : text;
  }
  const due = dueAt(order);
  if (order.scheduled_for && order.status === 'placed' && now < due) return `Booked for ${formatSlot(due)}`;
  return now < due ? `Expected around ${clock(due)}` : 'This is taking longer than usual. Thanks for waiting.';
}

/** Asks what to do when the kitchen has run out of a dish: drop it for a refund, or cancel the order. */
function RanOut({ order, onDone }) {
  const { busy, error, run } = useAction();
  const gone = order.items.filter((i) => i.ran_out === 'waiting');
  if (!gone.length || !['placed', 'confirmed', 'preparing'].includes(order.status)) return null;
  const allGone = order.items.every((i) => i.ran_out);
  const names = gone.map((i) => i.dish).join(' and ');
  const answer = (choice) => run(async () => { await api(`/orders/${order.id}/ran-out`, { method: 'POST', body: { answer: choice } }); await onDone(); });
  return (
    <section className="ran-out-ask" aria-labelledby="ran-out-title">
      <h2 id="ran-out-title">{order.restaurant_name} has run out of {names}</h2>
      <p>{allGone ? 'Nothing else is left in this order, so it can only be cancelled. Anything you paid comes back.' : `Remove ${gone.length === 1 ? 'it' : 'them'} and get what you paid for ${gone.length === 1 ? 'it' : 'them'} back in your wallet, or cancel the whole order.`}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <p className="actions">
        {!allGone && <button className="button" disabled={busy} onClick={() => answer('remove')}>Remove and get a refund</button>}
        <button className={allGone ? 'button' : 'button secondary'} disabled={busy} onClick={() => answer('cancel')}>Cancel the order</button>
      </p>
    </section>
  );
}

/** Makes a link that family or friends can open to follow the order without logging in. */
function ShareTracking({ order }) {
  const [link, setLink] = useState('');
  const [copied, setCopied] = useState(false);
  const { busy, error, run } = useAction();
  const share = () => run(async () => {
    const { token } = await api(`/orders/${order.id}/share`, { method: 'POST' });
    const url = `${location.origin}/track/${token}`;
    setLink(url);
    if (navigator.share) {
      try { await navigator.share({ title: 'Track my Tomato order', url }); } catch { /* closed without sharing */ }
      return;
    }
    try { await navigator.clipboard.writeText(url); setCopied(true); } catch { /* the link is shown to copy by hand */ }
  });
  return (
    <div className="share-tracking">
      <button className="button secondary" disabled={busy} onClick={share}><Share2 size={16} aria-hidden /> Share live tracking</button>
      {error && <p className="error" role="alert">{error}</p>}
      {link && (
        <>
          <p role="status">{copied ? 'Link copied. ' : ''}Anyone with this link can see where your order is until it arrives. It does not show your name, phone number or address.</p>
          <input readOnly aria-label="Tracking link" value={link} onFocus={(e) => e.target.select()} />
        </>
      )}
    </div>
  );
}

/** The page someone opens from a shared link. It checks for news every few seconds, as there is no login to send it live. */
export function SharedTracking() {
  const { token } = useParams();
  const { data: o, error, reload } = useLoad(`/track/${encodeURIComponent(token)}`);
  const now = useNow();
  const ended = /ended/.test(error ?? '');
  useEffect(() => {
    if (ended) return;
    const timer = setInterval(reload, 10_000);
    return () => clearInterval(timer);
  }, [reload, ended]);
  if (!o || ended) {
    return error
      ? <div className="notice"><p role="alert">{error}</p><Link className="button" to="/">Order on Tomato</Link></div>
      : <p className="notice" role="status">Loading order…</p>;
  }
  const order = { ...o, agent_name: 'Your delivery agent' };
  const agent = o.tracking?.agent;
  return (
    <div className="shared-tracking">
      <Heading aria-live="polite">{t(statusLabels[o.status])}</Heading>
      <p>An order from <strong>{o.restaurant_name}</strong>, shared with you.</p>
      <p className="arrival">{o.almost_there ? 'Your food is almost there.' : arrivalText(order, agent, now)}</p>
      {o.tracking && <TrackMap tracking={o.tracking} agent={agent} />}
      <Tracker order={o} />
    </div>
  );
}

/** The customer's rating, which they can change for a day after writing it. */
function YourReview({ order: o, onSaved }) {
  const v = o.review;
  const [editing, setEditing] = useState(false);
  const [rating, setRating] = useState(v.rating);
  const [comment, setComment] = useState(v.comment);
  const { busy, error, run } = useAction();
  const save = (event) => {
    event.preventDefault();
    run(async () => { await api(`/orders/${o.id}/review`, { method: 'PUT', body: { rating, comment } }); await onSaved(); setEditing(false); });
  };
  if (editing) {
    return (
      <form className="review-form" onSubmit={save}>
        <StarInput legend={`Food from ${o.restaurant_name}`} name="edit-rating" value={rating} onChange={setRating} />
        <label className="field"><span>Review (optional)</span><textarea rows="3" maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="row">
          <button className="button" disabled={busy}>Save changes</button>
          <button type="button" className="link" onClick={() => { setEditing(false); setRating(v.rating); setComment(v.comment); }}>Cancel</button>
        </div>
      </form>
    );
  }
  return (
    <>
      <p><Stars value={v.rating} /> Food{v.edited_at && <small> (edited)</small>}</p>
      {v.agent_rating && <p><Stars value={v.agent_rating} /> Delivery</p>}
      <ReviewBody review={v} from={o.restaurant_name} />
      {v.editable && <p><button className="link" onClick={() => setEditing(true)}>Edit your review</button> <small>You can change it for a day after rating.</small></p>}
    </>
  );
}

const CANCEL_WHY = { changed_mind: 'Changed my mind', mistake: 'Ordered by mistake', too_long: 'It is taking too long', wrong_details: 'Wrong address or dishes' };

/** Cancelling asks why first, though the customer need not say. */
function CancelOrder({ busy, onCancel }) {
  const [asking, setAsking] = useState(false);
  const [why, setWhy] = useState(null);
  if (!asking) return <p><button className="button secondary" disabled={busy} onClick={() => setAsking(true)}>Cancel order</button></p>;
  return (
    <div className="cancel-order" role="group" aria-labelledby="cancel-why">
      <p id="cancel-why"><strong>Cancel this order?</strong> Tell the restaurant why, if you like.</p>
      <div className="filters">
        {Object.entries(CANCEL_WHY).map(([key, label]) => <button key={key} type="button" className="chip" aria-pressed={why === key} onClick={() => setWhy(why === key ? null : key)}>{label}</button>)}
      </div>
      <div className="row">
        <button className="button" disabled={busy} onClick={() => onCancel(why)}>Cancel order</button>
        <button className="link" disabled={busy} onClick={() => { setAsking(false); setWhy(null); }}>Keep my order</button>
      </div>
    </div>
  );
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

  async function cancel(why) {
    setCancelling(true);
    setActionError('');
    try { await api(`/orders/${o.id}/cancel`, { method: 'POST', body: { why } }); } catch (err) { setActionError(err.message); }
    await reload();
    setCancelling(false);
  }

  const unpaid = o.status === 'awaiting_payment';
  const toWallet = o.wallet_used + (o.payment_status === 'refunded' && o.gateway !== 'razorpay' ? o.total : 0);
  const active = !unpaid && !['delivered', 'cancelled'].includes(o.status);
  return (
    <>
      <Heading aria-live="polite">{statusOf(o)}</Heading>
      {(actionError || error) && <p className="error" role="alert">{actionError || error}</p>}
      <div className="split">
        <section>
          <RanOut order={o} onDone={reload} />
          {active && <p className="arrival">{arrivalText(o, agent, now)}</p>}
          {o.stop_before && <p className="hint">{t('One stop before you: {name} is delivering another order on the way first.', { name: o.agent_name })}</p>}
          {o.status === 'picked_up' && o.waiting_since && <p className="error" role="alert">{t('Your delivery agent is at your door and cannot reach you. Please answer by {time}, or the order may be taken back.', { time: clock(new Date(new Date(o.waiting_since).getTime() + 10 * 60_000)) })}</p>}
          {active && o.promised_by && <p className="hint">{t('Promised by {time}. If it is more than 10 minutes late, ₹{n} goes to your wallet.', { time: clock(o.promised_by), n: o.late_credit })}</p>}
          {o.late_refund && <p>{t('Sorry this order was late. ₹{n} is in your wallet.', { n: o.late_refund })} <Link to="/wallet">{t('Wallet')}</Link></p>}
          {active && o.tracking && <TrackMap tracking={o.tracking} agent={agent} />}
          {o.status === 'cancelled'
            ? <p>{o.cancel_reason}{/[.!?]$/.test(o.cancel_reason) ? '' : '.'}{o.payment_status === 'refunded' && o.gateway === 'razorpay' && ' Your payment has been refunded. Banks can take 5 to 7 days to show it.'}{o.payment_status === 'refund_due' && ' Your payment is being refunded.'}{toWallet > 0 && <> ₹{toWallet} is back in your <Link to="/wallet">wallet</Link>.</>}</p>
            : !unpaid && <Tracker order={o} />}
          {unpaid && <Pay key={o.id} order={o} startNow={justOrdered} reload={reload} />}
          {(o.status === 'placed' || unpaid) && <CancelOrder busy={cancelling} onCancel={cancel} />}
          {active && !o.pickup && <ShareTracking order={o} />}
          {active && o.agent_name && <Chat key={o.agent_name} orderId={o.id} name={o.agent_name} unread={o.unread} />}
          {active && (
            <div className="code">
              {!leaveAtDoor(o) && <><p>{o.pickup ? 'Pickup code' : 'Delivery code'}</p><strong>{o.delivery_code}</strong></>}
              <p>{o.pickup ? 'Show this code at the counter when you collect your food.' : leaveAtDoor(o) ? 'The agent will leave the food at your door, so no code is needed.'
                : o.recipient_name ? `Share this code with ${o.recipient_name}. They give it to the agent once they have the food.`
                  : 'Give this code to the delivery agent only when you have your food.'}</p>
            </div>
          )}
          {['delivered', 'cancelled'].includes(o.status) && <p><OrderAgain order={o} /></p>}
          {!unpaid && <p className="order-links">{o.status === 'delivered' && <Link to={`/orders/${o.id}/invoice`}>See the invoice</Link>}<Link to={`/orders/${o.id}/help`}>Get help with this order</Link></p>}
          {o.can_tip && <TipForm order={o} onDone={reload} />}
          {o.tip_after > 0 && <p className="tipped">You tipped {o.agent_name} ₹{o.tip_after} after delivery. Thank you!</p>}
          {o.status === 'delivered' && !o.review && <ReviewForm order={o} onSaved={reload} />}
          {o.review && (
            <div className="your-review">
              <h2>Your rating</h2>
              <YourReview order={o} onSaved={reload} />
            </div>
          )}
          {o.kitchen_notes.length > 0 && (
            <div className="kitchen-notes">
              <h2>From {o.restaurant_name}</h2>
              <ul>{o.kitchen_notes.map((n) => <li key={n.at}>{n.text} <small>{clock(n.at)}</small></li>)}</ul>
            </div>
          )}
          <dl className="details">
            <dt>Order</dt><dd>#{o.id}, {formatTime(o.created_at)}</dd>
            {o.scheduled_for && <><dt>Booked for</dt><dd>{formatSlot(o.scheduled_for)}</dd></>}
            {o.pickup
              ? <><dt>Pick up from</dt><dd>{o.restaurant_name}, {o.restaurant_area}{o.restaurant_lat != null && <><br /><a href={`https://www.google.com/maps/dir/?api=1&destination=${o.restaurant_lat},${o.restaurant_lng}`} target="_blank" rel="noreferrer">Get directions</a> <small>(opens Google Maps)</small></>}</dd></>
              : <><dt>Deliver to</dt><dd>{o.recipient_name && <>{o.recipient_name}, {o.recipient_phone}<br /></>}{o.address}, {o.area}{o.directions && <><br />{o.directions}</>}</dd></>}
            {o.instructions.length > 0 && <><dt>Instructions</dt><dd>{instructionsText(o.instructions)}</dd></>}
            {o.no_cutlery && <><dt>Cutlery</dt><dd>Not needed</dd></>}
            <dt>Payment</dt><dd>{paymentMethod(o)}{paymentState[o.payment_status] && `, ${paymentState[o.payment_status]}`}</dd>
            {o.agent_name && <><dt>Delivery agent</dt><dd>{o.agent_name}{o.agent_phone && <><br /><CallLink who={o.agent_name} phone={o.agent_phone} /></>}</dd></>}
            {o.note && <><dt>Note</dt><dd>{o.note}</dd></>}
            {o.door_photo && <><dt>{t('Left at your door')}</dt><dd><a href={o.door_photo} target="_blank" rel="noreferrer"><img className="door-photo" src={o.door_photo} alt={t('Your food at the door, taken by the delivery agent. Opens full size.')} width="240" height="180" loading="lazy" /></a></dd></>}
          </dl>
        </section>
        <aside className="panel">
          <h2><Link to={`/restaurants/${o.restaurant_id}`}>{o.restaurant_name}</Link></h2>
          <ul className="lines">
            {o.items.map((i) => (
              <li key={i.id} className={i.ran_out ? 'ran-out' : undefined}>
                <VegMark isVeg={i.is_veg} isEgg={i.is_egg} />
                <span className="grow">{i.quantity} × {i.name}{i.note && <><br /><small>{t('Note')}: {i.note}</small></>}{i.ran_out && <><br /><small>{i.ran_out === 'removed' ? 'Ran out, refunded' : 'Ran out'}</small></>}</span>
                <span className="amount">₹{i.price * i.quantity}</span>
              </li>
            ))}
          </ul>
          <Bill bill={o} />
        </aside>
      </div>
    </>
  );
}
