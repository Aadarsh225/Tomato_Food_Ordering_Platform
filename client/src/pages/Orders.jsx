import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { Bill, VegMark, formatTime, statusLabels } from '../Bits.jsx';

function useLoad(path) {
  const [state, setState] = useState({});
  useEffect(() => {
    let stale = false;
    setState({});
    api(path)
      .then((data) => { if (!stale) setState({ data }); })
      .catch((err) => { if (!stale) setState({ error: err.message }); });
    return () => { stale = true; };
  }, [path]);
  return state;
}

export function OrderList() {
  const { data: orders, error } = useLoad('/orders');
  return (
    <>
      <h1>Your orders</h1>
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
                <p>{formatTime(o.created_at)}</p>
              </div>
              <div className="order-side"><strong>{statusLabels[o.status]}</strong><span>₹{o.total}</span></div>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

export function OrderDetails() {
  const { id } = useParams();
  const { data: o, error } = useLoad(`/orders/${encodeURIComponent(id)}`);
  if (error) return <div className="notice"><p className="error" role="alert">{error}</p><Link to="/orders">See your orders</Link></div>;
  if (!o) return <p className="notice" role="status">Loading order…</p>;

  const active = !['delivered', 'cancelled'].includes(o.status);
  const payment = o.payment_method === 'cod' ? 'Cash on delivery' : 'Online (demo)';
  return (
    <>
      <h1>{statusLabels[o.status]}</h1>
      <div className="split">
        <section>
          {o.status === 'placed' && <p>{o.restaurant_name} usually delivers in about {o.eta_minutes} minutes. Your order is waiting to be confirmed.</p>}
          {o.status === 'cancelled' && <p>{o.cancel_reason}{o.payment_status === 'refunded' && ' Your payment has been refunded (demo).'}</p>}
          {active && (
            <div className="code">
              <p>Delivery code</p>
              <strong>{o.delivery_code}</strong>
              <p>Give this code to the delivery agent only when you have your food.</p>
            </div>
          )}
          <dl className="details">
            <dt>Order</dt><dd>#{o.id}, {formatTime(o.created_at)}</dd>
            <dt>Deliver to</dt><dd>{o.address}, {o.area}</dd>
            <dt>Payment</dt><dd>{payment}{o.payment_status !== 'pending' && `, ${o.payment_status}`}</dd>
            {o.agent_name && <><dt>Delivery agent</dt><dd>{o.agent_name}{o.agent_phone && <>, <a href={`tel:+91${o.agent_phone}`}>{o.agent_phone}</a></>}</dd></>}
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
