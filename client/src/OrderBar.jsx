import { ChevronRight } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { clock, formatSlot, statusLabels } from './Bits.jsx';
import { useLoad, useNow } from './hooks.js';
import { dueAt } from './pages/Orders.jsx';

/** The customer's order on its way, at the bottom of every page except that order's own. */
export default function OrderBar() {
  const { data } = useLoad('/orders/active');
  const { pathname } = useLocation();
  const now = useNow();
  const order = data?.[0];
  if (!order || pathname === `/orders/${order.id}` || pathname === '/checkout') return null;
  const due = dueAt(order);
  const when = order.pickup ? (order.status === 'ready' ? 'Ready to collect' : order.ready_by ? `Ready around ${clock(order.ready_by)}` : 'Waiting for the restaurant')
    : order.scheduled_for && order.status === 'placed' ? `Booked for ${formatSlot(order.scheduled_for)}`
    : now < due ? `Arriving around ${clock(due)}` : 'Almost there';
  return (
    <div className="order-bar" role="region" aria-label="Your order">
      <Link className="wrap" to={`/orders/${order.id}`}>
        <img src={order.restaurant_image} alt="" width="44" height="44" />
        <span className="grow"><strong>{order.restaurant_name}</strong><span>{statusLabels[order.status]} · {when}</span></span>
        {data.length > 1 && <small>+{data.length - 1} more</small>}
        <span className="track">Track <ChevronRight size={18} aria-hidden /></span>
      </Link>
    </div>
  );
}
