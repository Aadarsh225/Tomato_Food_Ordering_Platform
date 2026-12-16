import { Minus, Plus } from 'lucide-react';
import { formatKm } from './geo.js';
import { MAX_QUANTITY, useCart } from './cart.jsx';

export function VegMark({ isVeg }) {
  const label = isVeg ? 'Vegetarian' : 'Non-vegetarian';
  return <span className={isVeg ? 'diet' : 'diet nonveg'} role="img" aria-label={label} title={label} />;
}

export function QuantityControl({ id, name }) {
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
      <dt>Item total</dt><dd>₹{bill.subtotal}</dd>
      {bill.discount > 0 && <><dt>Discount ({bill.coupon_code})</dt><dd className="saving">−₹{bill.discount}</dd></>}
      <dt>Delivery{bill.distance_km != null && ` (${formatKm(bill.distance_km)})`}</dt><dd>{bill.delivery_fee ? `₹${bill.delivery_fee}` : 'Free'}</dd>
      <dt>Tax (5%)</dt><dd>₹{bill.tax}</dd>
      <dt className="total">Total</dt><dd className="total">₹{bill.total}</dd>
    </dl>
  );
}

export const statusLabels = {
  placed: 'Order placed', confirmed: 'Confirmed', preparing: 'Being prepared', ready: 'Ready for pickup',
  picked_up: 'On the way', delivered: 'Delivered', cancelled: 'Cancelled',
};
export const formatTime = (value) => new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
