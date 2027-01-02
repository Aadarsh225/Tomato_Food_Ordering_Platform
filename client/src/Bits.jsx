import { Minus, Phone, Plus } from 'lucide-react';
import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { formatKm } from './geo.js';
import { MAX_QUANTITY, useCart } from './cart.jsx';
import { translate as t } from './lang.jsx';

/** Veg, egg or non-veg, as Indian menus mark them. An egg dish is not veg. */
export function VegMark({ isVeg, isEgg = false }) {
  const [label, kind] = isVeg ? ['Vegetarian', ''] : isEgg ? ['Contains egg', ' egg'] : ['Non-vegetarian', ' nonveg'];
  return <span className={`diet${kind}`} role="img" aria-label={label} title={label} />;
}

export function Checkbox({ label, ...input }) {
  return <label className="checkbox"><input type="checkbox" {...input} /> {label}</label>;
}

export function QuantityControl({ lineKey: id, name }) {
  const { quantityOf, setQuantity } = useCart();
  const quantity = quantityOf(id);
  return (
    <div className="quantity" role="group" aria-label={`Quantity of ${name}`}>
      <button aria-label="Remove one" onClick={() => setQuantity(id, quantity - 1)}><Minus size={16} /></button>
      <span aria-live="polite">{quantity}</span>
      <button aria-label="Add one" disabled={quantity >= MAX_QUANTITY} onClick={() => setQuantity(id, quantity + 1)}><Plus size={16} /></button>
    </div>
  );
}

export function Bill({ bill }) {
  return (
    <dl className="bill">
      <dt>{t('Item total')}</dt><dd>₹{bill.subtotal}</dd>
      {bill.deal_discount > 0 && <><dt>{bill.deal_text}</dt><dd className="saving">−₹{bill.deal_discount}</dd></>}
      {bill.discount > 0 && <><dt>{bill.rescued_from ? 'Food Rescue, half price' : `Discount (${bill.coupon_code})`}</dt><dd className="saving">−₹{bill.discount}</dd></>}
      {bill.gold_discount > 0 && <><dt>Tomato Gold</dt><dd className="saving">−₹{bill.gold_discount}</dd></>}
      {!bill.pickup && <><dt>{t('Delivery')}{bill.distance_km != null && ` (${formatKm(bill.distance_km)})`}</dt><dd>{bill.delivery_fee ? `₹${bill.delivery_fee}` : t('Free')}</dd></>}
      {bill.fees?.map((fee) => <Fragment key={fee.name}><dt>{t(fee.name)}</dt><dd>₹{fee.amount}</dd></Fragment>)}
      {bill.rescued_from ? <><dt>Tax</dt><dd>Included</dd></> : <><dt>{t('Tax (5%)')}</dt><dd>₹{bill.tax}</dd></>}
      {bill.tip > 0 && <><dt>{t('Tip for the delivery agent')}</dt><dd>₹{bill.tip}</dd></>}
      <dt className="total">{t('Total')}</dt><dd className="total">₹{bill.total + bill.wallet_used}</dd>
      {bill.wallet_used > 0 && <><dt>{t('From your wallet')}</dt><dd className="saving">−₹{bill.wallet_used}</dd><dt className="total">{t('To pay')}</dt><dd className="total">₹{bill.total}</dd></>}
      {bill.items_refund > 0 && <><dt>Refunded to your wallet for dishes that ran out</dt><dd className="saving">−₹{bill.items_refund}</dd></>}
      {bill.gold_saved > 0 && <dt className="gold-note">Gold saved you ₹{bill.gold_saved} on this order</dt>}
      {bill.gold_could_save > 0 && <dt className="gold-note"><Link to="/gold">Tomato Gold</Link> would save you ₹{bill.gold_could_save} on this order</dt>}
    </dl>
  );
}

/** What a customer can ask of the delivery agent. The same keys as the server. */
export const INSTRUCTIONS = { door: 'Leave at the door', no_bell: 'Don\u2019t ring the bell', no_call: 'Avoid calling' };
export const instructionsText = (keys) => keys.map((key) => INSTRUCTIONS[key]).join('. ');
/** The food can be left at the door without the code only once it is paid. */
export const leaveAtDoor = (o) => o.instructions.includes('door') && o.payment_status === 'paid';

/** "11 am" or "11:30 pm", from HH:MM. */
export const formatHour = (time) => {
  const [hour, minute] = time.split(':').map(Number);
  return `${hour % 12 || 12}${minute ? `:${String(minute).padStart(2, '0')}` : ''} ${hour < 12 ? 'am' : 'pm'}`;
};
/** For a dish served only at some times, such as "Served 7 am to 11 am". */
export const servedText = (d) => t('Served {from} to {until}', { from: formatHour(d.served_from), until: formatHour(d.served_until) });
export const hoursText = (r) => (r.opens_at === r.closes_at ? 'Open 24 hours' : `${formatHour(r.opens_at)} to ${formatHour(r.closes_at)}`);
/** For a restaurant that is not taking orders now. */
/** Today's date in India, as YYYY-MM-DD. */
export const todayInIndia = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
export const closedText = (r) => (r.closed_dates?.includes(todayInIndia()) ? t('Closed today for a holiday')
  : r.paused_until ? `Busy right now, taking orders again at ${clock(r.paused_until)}`
  : r.taking_orders ? `Opens at ${formatHour(r.opens_at)}` : 'Closed now');

/** Minutes until an open restaurant closes, India time, when that is half an hour or less. Otherwise null. */
export const closesSoon = (r, now = Date.now()) => {
  if (!r.is_open || r.opens_at === r.closes_at) return null;
  const [hour, minute] = r.closes_at.split(':').map(Number);
  const india = new Date(now + 5.5 * 3_600_000);
  const left = (hour * 60 + minute - (india.getUTCHours() * 60 + india.getUTCMinutes()) + 1440) % 1440;
  return left > 0 && left <= 30 ? left : null;
};

/** Opens the phone's dialler. The number is shown too, because most computers cannot call. */
export function CallLink({ who, phone }) {
  return <a className="button secondary call" href={`tel:+91${phone}`}><Phone size={17} aria-hidden /> Call {who.split(' ')[0]}, {phone}</a>;
}

export const statusLabels = {
  awaiting_payment: 'Waiting for payment',
  placed: 'Order placed', confirmed: 'Confirmed', preparing: 'Being prepared', ready: 'Ready for pickup',
  picked_up: 'On the way', delivered: 'Delivered', cancelled: 'Cancelled',
};
export const clock = (value) => new Date(value).toLocaleTimeString('en-IN', { timeStyle: 'short' });
/** A booked delivery time, such as "Fri, 18 Dec, 7:30 pm". */
export const dayOf = (slot) => new Date(slot).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' });
export const formatSlot = (value) => new Date(value).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
export const formatTime = (value) => new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
export const paymentMethod = (o) => (o.payment_method === 'cod' ? (o.pickup ? 'Pay at the counter' : 'Cash on delivery') : o.gateway === 'razorpay' ? 'Online' : o.gateway === 'wallet' ? 'Tomato wallet' : 'Online (demo)') + (o.wallet_used > 0 && o.total > 0 ? ' and wallet' : '');
export const paymentState = { paid: 'paid', refund_due: 'refund on its way', refunded: 'refunded' };
/** What an agent must do about payment. */
export const paymentText = (o) => (o.payment_method === 'cod' ? `Collect ₹${o.total} in cash` : 'Already paid, nothing to collect');

/** Dish tags, in the order the server keeps them. The last three say what a dish contains. */
export const HYGIENE_LABELS = { excellent: 'Excellent', very_good: 'Very good', good: 'Good', needs_improvement: 'Needs improvement' };
export const TAG_LABELS = { spicy: 'Spicy', healthy: 'Healthy', jain: 'Jain', nuts: 'Contains nuts', dairy: 'Contains dairy', gluten: 'Contains gluten' };
export const ALLERGENS = ['nuts', 'dairy', 'gluten'];
/** The allergens among a dish's tags that this customer avoids, such as ['dairy']. */
export const allergensIn = (tags = [], allergies = []) => tags.filter((x) => allergies.includes(x));

/** "Spicy" and "Healthy" as badges. */
export const DishBadges = ({ tags = [] }) => tags.filter((t) => !ALLERGENS.includes(t)).map((t) => <span key={t} className={`dish-tag ${t}`}>{TAG_LABELS[t]}</span>);

/** "Contains nuts, dairy · 450 kcal", or nothing. */
export function DishNote({ tags = [], calories }) {
  const contains = tags.filter((t) => ALLERGENS.includes(t));
  const parts = [contains.length > 0 && `Contains ${contains.join(', ')}`, calories && `${calories} kcal`].filter(Boolean);
  return parts.length > 0 && <p className="dish-note">{parts.join(' · ')}</p>;
}

/** 3rd to 10th, for stamp cards, which run from every 3rd to every 10th order. */
export const nth = (n) => `${n}${[11, 12, 13].includes(n % 100) ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

/** A customer's stamp card at a restaurant: dots for orders done, and when the reward comes. */
export function StampCard({ stamps: s }) {
  const left = s.every - 1 - s.have;
  return (
    <p className="offer-line stamp-line">
      <span className="stamps" aria-hidden="true">{Array.from({ length: s.every }, (_, i) => <i key={i} className={i < s.have ? 'done' : i === s.every - 1 ? 'reward' : ''} />)}</span>
      <span><strong>Stamp card:</strong> {s.due ? `your next order here gets ₹${s.reward} off` : s.have ? `${left} more ${left === 1 ? 'order' : 'orders'}, then ₹${s.reward} off` : `every ${nth(s.every)} order here gets ₹${s.reward} off`}</span>
    </p>
  );
}
