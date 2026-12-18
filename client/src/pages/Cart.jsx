import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '../api.js';
import { Bill, QuantityControl, VegMark, closedText } from '../Bits.jsx';
import { choicesText, lineKey, useBill, useCart } from '../cart.jsx';
import Heading from '../Heading.jsx';
import { usePlace } from '../place.jsx';

function Coupons({ bill }) {
  const { cart, setCoupon } = useCart();
  const [offers, setOffers] = useState([]);
  const [code, setCode] = useState('');

  // Offers are a convenience; a code can still be typed if they fail to load.
  useEffect(() => { api(`/orders/coupons?restaurantId=${cart.restaurantId}`).then(setOffers).catch(() => {}); }, [cart.restaurantId]);

  if (cart.couponCode && !bill?.coupon_error) {
    return (
      <p className="row">
        <span>{bill ? <><strong>{cart.couponCode}</strong> applied</> : 'Checking coupon…'}</span>
        <button className="link danger" onClick={() => setCoupon('')}>Remove</button>
      </p>
    );
  }
  const apply = (event) => { event.preventDefault(); if (code.trim()) setCoupon(code.trim().toUpperCase()); };
  return (
    <>
      <form className="row coupon" onSubmit={apply}>
        <input aria-label="Coupon code" placeholder="Coupon code" maxLength={30} value={code} onChange={(e) => setCode(e.target.value)} />
        <button className="button secondary">Apply</button>
      </form>
      {bill?.coupon_error && (
        <p className="row"><span className="error" role="alert">{bill.coupon_error}</span><button className="link" onClick={() => setCoupon('')}>Dismiss</button></p>
      )}
      <ul className="offers">
        {offers.map((o) => (
          <li key={o.code}><span><strong>{o.code}</strong><br />{o.description}</span><button className="link" aria-label={`Use ${o.code}`} onClick={() => setCoupon(o.code)}>Use</button></li>
        ))}
      </ul>
    </>
  );
}

export default function Cart() {
  const { cart, setQuantity } = useCart();
  const { address } = usePlace();
  // Set when this cart was filled from a past order.
  const missing = useLocation().state?.missing;
  const { bill, lastBill, error, reload } = useBill(cart, address?.id);

  if (!cart.items.length) {
    return <div className="notice"><Heading>Your cart is empty</Heading><p>Add dishes from a restaurant to start an order.</p><Link className="button" to="/">Browse restaurants</Link></div>;
  }

  const soldOut = new Set(bill?.unavailable);
  const currentPrice = new Map(bill?.lines.map((line) => [line.index, line.price]));
  const closed = bill && !bill.restaurant.taking_orders;
  const ready = bill && !closed && !soldOut.size && !bill.coupon_error;
  return (
    <>
      <Heading>Your cart</Heading>
      <div className="split">
        <section>
          <h2>From <Link to={`/restaurants/${cart.restaurantId}`}>{cart.restaurantName}</Link></h2>
          {missing?.length > 0 && <p role="status">No longer available, so not added: {missing.join(', ')}.</p>}
          {closed && <p className="error" role="alert">This restaurant is closed right now.</p>}
          {bill?.restaurant.taking_orders && !bill.restaurant.is_open && <p role="status">{closedText(bill.restaurant)}. Choose a delivery time at checkout.</p>}
          <ul className="lines">
            {cart.items.map((item, index) => (
              <li key={lineKey(item)}>
                <VegMark isVeg={item.is_veg} />
                <span className="grow">{item.name}{choicesText(item) && <><br /><small>{choicesText(item)}</small></>}{soldOut.has(index) && <><br /><strong className="error">Not available now</strong></>}</span>
                {soldOut.has(index)
                  ? <button className="link danger" onClick={() => setQuantity(lineKey(item), 0)}>Remove</button>
                  : <><QuantityControl lineKey={lineKey(item)} name={item.name} /><span className="amount">₹{(currentPrice.get(index) ?? item.price) * item.quantity}</span></>}
              </li>
            ))}
          </ul>
        </section>
        <aside className="panel">
          <h2>Coupon</h2>
          <Coupons bill={bill} />
          <h2>Bill</h2>
          {error && <p className="error" role="alert">{error} <button className="link" onClick={reload}>Try again</button></p>}
          {!error && (lastBill ? <Bill bill={lastBill} /> : <p role="status">Working out your bill…</p>)}
          {lastBill && (lastBill.distance_km == null
            ? lastBill.delivery_fee > 0 && <p>Delivery costs more for longer trips. You will see the exact fee when you choose an address.</p>
            : <p>Delivering to {address?.label}, {address?.line}.</p>)}
          {ready
            ? <Link className="button wide" to="/checkout">Continue to checkout</Link>
            : <button className="button wide" disabled>Continue to checkout</button>}
        </aside>
      </div>
    </>
  );
}
