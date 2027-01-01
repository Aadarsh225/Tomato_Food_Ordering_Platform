import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '../api.js';
import { Bill, QuantityControl, VegMark, closedText } from '../Bits.jsx';
import { MAX_DISH_NOTE, choicesText, lineKey, useBill, useCart } from '../cart.jsx';
import Heading from '../Heading.jsx';
import { useLoad } from '../hooks.js';
import { usePlace } from '../place.jsx';
import { GroupNote } from './Group.jsx';
import { translate as t } from '../lang.jsx';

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
        <button className="link danger" onClick={() => setCoupon('')}>{t('Remove')}</button>
      </p>
    );
  }
  const apply = (event) => { event.preventDefault(); if (code.trim()) setCoupon(code.trim().toUpperCase()); };
  return (
    <>
      <form className="row coupon" onSubmit={apply}>
        <input aria-label={t('Coupon code')} placeholder={t('Coupon code')} maxLength={30} value={code} onChange={(e) => setCode(e.target.value)} />
        <button className="button secondary">{t('Apply')}</button>
      </form>
      {bill?.coupon_error && (
        <p className="row"><span className="error" role="alert">{bill.coupon_error}</span><button className="link" onClick={() => setCoupon('')}>Dismiss</button></p>
      )}
      <ul className="offers">
        {offers.map((o) => (
          <li key={o.code}><span><strong>{o.code}</strong><br />{o.description}</span><button className="link" aria-label={`Use ${o.code}`} onClick={() => setCoupon(o.code)}>{t('Use')}</button></li>
        ))}
      </ul>
    </>
  );
}

/** How close the cart is to the restaurant's own deal. */
function DealHint({ bill, cart }) {
  const { deal } = bill;
  if (!deal || bill.deal_discount) return null;
  if (!deal.live) return <p className="deal-hint">{deal.text}: not on now. It comes off orders placed in those hours.</p>;
  const free = deal.kind === 'free_dish';
  const freeInCart = free && cart.items.some((item) => item.id === deal.dish_id);
  if (free && !freeInCart) return <p className="deal-hint">Add {deal.dish} to your cart: it is free on orders above ₹{deal.min}.</p>;
  // A free dish counts on its own, so the rest of the food has to reach the minimum.
  const short = deal.min - bill.subtotal + (free ? bill.lines.find((line) => line.id === deal.dish_id)?.price ?? 0 : 0);
  return short > 0 && <p className="deal-hint">Add ₹{short} more to get {free ? `${deal.dish} free` : deal.text.replace(/ above ₹\d+/, '').replace(/, [^,]*$/, (hours) => (deal.from ? '' : hours))}.</p>;
}

/** Dishes that go with the cart, from menu sections it does not have yet. */
function CompleteMeal({ cart }) {
  const { add } = useCart();
  const ids = [...new Set(cart.items.map((item) => item.id))].join(',');
  const { data } = useLoad(`/restaurants/${cart.restaurantId}/suggestions?items=${ids}`);
  if (!data?.length) return null;
  return (
    <section className="complete-meal" aria-labelledby="complete-title">
      <h2 id="complete-title">{t('Complete your meal')}</h2>
      <ul>
        {data.map((dish) => (
          <li key={dish.id}>
            {dish.image && <img src={dish.image} alt="" width="96" height="72" loading="lazy" />}
            <span className="grow"><VegMark isVeg={dish.is_veg} isEgg={dish.is_egg} /> {dish.name}<br /><small>₹{dish.price}</small></span>
            <button className="button secondary" aria-label={`Add ${dish.name}`} onClick={() => add({ id: cart.restaurantId, name: cart.restaurantName }, dish)}>Add</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A short note for the kitchen about one dish, opened only when wanted. */
function DishNote({ item }) {
  const { setNote } = useCart();
  const [open, setOpen] = useState(Boolean(item.note));
  if (!open) return <button className="link dish-note" onClick={() => setOpen(true)}>{t('Add a note for the kitchen')}</button>;
  return (
    <input className="dish-note" autoFocus={!item.note} value={item.note ?? ''} maxLength={MAX_DISH_NOTE} placeholder={t('For example: less spicy, no onion')}
      aria-label={t('Note for the kitchen about {name}', { name: item.name })}
      onChange={(e) => setNote(lineKey(item), e.target.value)} onBlur={(e) => !e.target.value.trim() && (setNote(lineKey(item), ''), setOpen(false))} />
  );
}

export default function Cart() {
  const { cart, setQuantity } = useCart();
  const { address } = usePlace();
  // Set when this cart was filled from a past order.
  const { missing, dearer } = useLocation().state ?? {};
  const { bill, lastBill, error, canRetry, reload } = useBill(cart, address?.id);

  if (!cart.items.length) {
    return <div className="notice"><Heading>{t('Your cart is empty')}</Heading><p>{t('Add dishes from a restaurant to start an order.')}</p><Link className="button" to="/">{t('Browse restaurants')}</Link></div>;
  }

  const soldOut = new Set(bill?.unavailable);
  const currentPrice = new Map(bill?.lines.map((line) => [line.index, line.price]));
  const closed = bill && !bill.restaurant.taking_orders;
  const ready = bill && !closed && !soldOut.size && !bill.coupon_error;
  return (
    <>
      <Heading>{t('Your cart')}</Heading>
      <div className="split">
        <section>
          <h2>{t('From')} <Link to={`/restaurants/${cart.restaurantId}`}>{cart.restaurantName}</Link></h2>
          <GroupNote restaurantId={cart.restaurantId} />
          {missing?.length > 0 && <p role="status">No longer available, so not added: {missing.join(', ')}.</p>}
          {dearer?.length > 0 && <p role="status">Prices have gone up since that order: {dearer.map((d) => `${d.name}, ₹${d.was} then, ₹${d.now} now`).join('; ')}.</p>}
          {closed && <p className="error" role="alert">This restaurant is closed right now.</p>}
          {bill?.restaurant.taking_orders && !bill.restaurant.is_open && <p role="status">{closedText(bill.restaurant)}. Choose a delivery time at checkout.</p>}
          <ul className="lines">
            {cart.items.map((item, index) => (
              <li key={lineKey(item)}>
                <VegMark isVeg={item.is_veg} isEgg={item.is_egg} />
                <span className="grow">{item.name}{choicesText(item) && <><br /><small>{choicesText(item)}</small></>}{soldOut.has(index) && <><br /><strong className="error">{bill.only_left[index] === undefined ? t('Not available now') : bill.only_left[index] ? t('Only {n} left today', { n: bill.only_left[index] }) : t('Sold out for today')}</strong></>}</span>
                {soldOut.has(index)
                  ? <>{bill.only_left[index] > 0 && <button className="link" onClick={() => setQuantity(lineKey(item), bill.only_left[index])}>{t('Keep {n}', { n: bill.only_left[index] })}</button>}<button className="link danger" onClick={() => setQuantity(lineKey(item), 0)}>{t('Remove')}</button></>
                  : <><QuantityControl lineKey={lineKey(item)} name={item.name} /><span className="amount">₹{(currentPrice.get(index) ?? item.price) * item.quantity}</span></>}
                {!cart.groupToken && <DishNote item={item} />}
              </li>
            ))}
          </ul>
          {bill && <DealHint bill={bill} cart={cart} />}
          <CompleteMeal cart={cart} />
        </section>
        <aside className="panel">
          <h2>{t('Coupon')}</h2>
          <Coupons bill={bill} />
          <h2>{t('Bill')}</h2>
          {error && <p className="error" role="alert">{error}{canRetry && <> <button className="link" onClick={reload}>Try again</button></>}</p>}
          {!error && (lastBill ? <Bill bill={lastBill} /> : <p role="status">Working out your bill…</p>)}
          {lastBill && (lastBill.distance_km == null
            ? lastBill.delivery_fee > 0 && <p>Delivery costs more for longer trips. You will see the exact fee when you choose an address.</p>
            : <p>Delivering to {address?.label}, {address?.line}.</p>)}
          {lastBill?.min_order_short > 0 && <p className="deal-hint">{lastBill.restaurant.name} delivers orders from ₹{lastBill.restaurant.min_order}. Add ₹{lastBill.min_order_short} more, or pick it up yourself.</p>}
          {ready
            ? <Link className="button wide" to="/checkout">{t('Continue to checkout')}</Link>
            : <button className="button wide" disabled>{t('Continue to checkout')}</button>}
        </aside>
      </div>
    </>
  );
}
