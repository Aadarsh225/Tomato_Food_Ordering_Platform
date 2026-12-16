import { startTransition, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import Addresses from '../Addresses.jsx';
import { api } from '../api.js';
import { Bill } from '../Bits.jsx';
import { toOrder, useBill, useCart } from '../cart.jsx';
import Heading from '../Heading.jsx';
import { usePlace } from '../place.jsx';

const newRequestId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

export default function Checkout() {
  const { cart, clear } = useCart();
  const { chosenId, choose } = usePlace();
  const [addressId, setAddressId] = useState(null);
  // The home page and cart then use the same address.
  const select = (id) => { setAddressId(id); if (id) choose({ addressId: id }); };
  const { bill, lastBill, error: billError, reload } = useBill(cart, addressId);
  const navigate = useNavigate();
  // Stays the same across retries, so a lost response cannot lead to two orders.
  const [requestId] = useState(newRequestId);
  const [paymentMethod, setPaymentMethod] = useState('cod');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!cart.items.length) {
    return <div className="notice"><Heading>Your cart is empty</Heading><Link className="button" to="/">Browse restaurants</Link></div>;
  }

  async function placeOrder() {
    setBusy(true);
    setError('');
    try {
      const { id } = await api('/orders', {
        method: 'POST',
        body: { ...toOrder(cart), addressId, paymentMethod, note, requestId, total: bill.total },
      });
      // Together, so the empty cart is never shown before the order page.
      startTransition(() => {
        navigate(`/orders/${id}`, { replace: true });
        clear();
      });
    } catch (err) {
      setError(err.message);
      setBusy(false);
      reload();
    }
  }

  const needsCart = bill && (!bill.restaurant.is_open || bill.unavailable.length > 0 || bill.coupon_error);
  return (
    <>
      <Heading>Checkout</Heading>
      <div className="split">
        <div>
          <section className="step">
            <h2>Deliver to</h2>
            <Addresses selectedId={addressId} preferredId={chosenId} onSelect={select} onPinMoved={reload} />
          </section>
          <section className="step">
            <h2>Pay with</h2>
            <ul className="options">
              <li><label><input type="radio" name="payment" checked={paymentMethod === 'cod'} onChange={() => setPaymentMethod('cod')} /><span><strong>Cash on delivery</strong><br />Pay the delivery agent when your food arrives</span></label></li>
              <li><label><input type="radio" name="payment" checked={paymentMethod === 'online'} onChange={() => setPaymentMethod('online')} /><span><strong>Pay online (demo)</strong><br />No card is needed and no money is taken</span></label></li>
            </ul>
          </section>
          <section className="step">
            <label className="field">
              <span>Note for the restaurant or delivery agent (optional)</span>
              <textarea rows="2" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
          </section>
        </div>
        <aside className="panel">
          <h2>{cart.restaurantName}</h2>
          <ul className="summary">{cart.items.map((item) => <li key={item.id}>{item.quantity} × {item.name}</li>)}</ul>
          {lastBill ? <Bill bill={lastBill} /> : !billError && <p role="status">Working out your bill…</p>}
          {(error || billError) && <p className="error" role="alert">{error || billError}</p>}
          {needsCart && <p>Something in your cart needs attention. <Link to="/cart">Review cart</Link></p>}
          {!addressId && <p>Save a delivery address to continue.</p>}
          <button className="button wide" disabled={busy || !bill || !addressId || Boolean(needsCart)} onClick={placeOrder}>
            {busy ? 'Placing order…' : `Place order${bill ? ` · ₹${bill.total}` : ''}`}
          </button>
        </aside>
      </div>
    </>
  );
}
