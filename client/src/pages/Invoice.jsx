import { ArrowLeft, Printer } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { Bill, formatTime, paymentMethod } from '../Bits.jsx';
import { useAuth } from '../auth.jsx';
import Heading from '../Heading.jsx';
import { useLoad } from '../hooks.js';

/** A delivered order's invoice. The browser's print window can also save it as a PDF. */
export default function Invoice() {
  const { id } = useParams();
  const { user } = useAuth();
  const { data: o, error } = useLoad(`/orders/${encodeURIComponent(id)}`);
  if (!o) return error ? <p className="notice error" role="alert">{error}</p> : <p className="notice" role="status">Loading invoice…</p>;
  if (o.status !== 'delivered') return <div className="notice"><p>The invoice is ready once the order is delivered.</p><Link to={`/orders/${o.id}`}>Back to the order</Link></div>;
  return (
    <div className="invoice">
      <div className="row no-print">
        <Link className="back" to={`/orders/${o.id}`}><ArrowLeft size={17} aria-hidden /> Back to the order</Link>
        <button className="button call" onClick={() => print()}><Printer size={17} aria-hidden /> Print or save as PDF</button>
      </div>
      <Heading>Invoice #{o.id}</Heading>
      <dl className="details">
        <dt>Restaurant</dt><dd>{o.restaurant_name}</dd>
        <dt>Customer</dt><dd>{user.name}</dd>
        <dt>Delivered to</dt><dd>{o.address}, {o.area}</dd>
        <dt>Ordered</dt><dd>{formatTime(o.created_at)}</dd>
        <dt>Delivered</dt><dd>{formatTime(o.delivered_at)}</dd>
        <dt>Payment</dt><dd>{paymentMethod(o)}, paid</dd>
      </dl>
      <table className="compact">
        <thead><tr><th>Dish</th><th>Quantity</th><th>Price</th><th>Amount</th></tr></thead>
        <tbody>{o.items.map((i) => <tr key={i.id}><td>{i.name}{i.ran_out && ' (ran out, refunded)'}</td><td>{i.quantity}</td><td>₹{i.price}</td><td>₹{i.price * i.quantity}</td></tr>)}</tbody>
      </table>
      <Bill bill={o} />
    </div>
  );
}
