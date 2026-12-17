import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { useAction } from './hooks.js';

// Nothing can be typed here, so nobody enters real card details into a demo.
const METHODS = [
  { name: 'UPI', detail: 'Demo UPI ID: customer@demo' },
  { name: 'Card', detail: 'Demo card ending in 1111' },
  { name: 'Net banking', detail: 'Demo Bank' },
];
const bankDelay = () => new Promise((resolve) => { setTimeout(resolve, 1500); });

/** Stands in for a payment window when no payment service is set up. */
export default function DemoPay({ order, reload, onClose }) {
  const dialog = useRef(null);
  const [method, setMethod] = useState(METHODS[0].name);
  const { busy, error, run } = useAction();
  useEffect(() => { dialog.current.showModal(); }, []);

  const pay = (succeeds) => run(async () => {
    await bankDelay();
    if (!succeeds) throw new Error('The payment failed. No money was taken. Try again or choose another way to pay.');
    await api(`/orders/${order.id}/payment/confirm`, { method: 'POST' });
    await reload();
  });

  return (
    <dialog ref={dialog} className="choose" aria-labelledby="pay-title" onCancel={(e) => { if (busy) e.preventDefault(); }} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); pay(true); }}>
        <h2 id="pay-title">Pay ₹{order.total}</h2>
        <p>{order.restaurant_name}, order #{order.id}</p>
        <p className="demo-note">Demo: no money is taken</p>
        <fieldset disabled={busy}>
          <legend>Pay with</legend>
          {METHODS.map((m) => (
            <label key={m.name}>
              <input type="radio" name="method" checked={m.name === method} onChange={() => setMethod(m.name)} />
              <span><strong>{m.name}</strong><br />{m.detail}</span>
            </label>
          ))}
        </fieldset>
        {error && <p className="error" role="alert">{error}</p>}
        <p role="status">{busy && 'Processing your payment…'}</p>
        <button className="button wide" disabled={busy}>Pay ₹{order.total}</button>
        <div className="row">
          <button type="button" className="link" disabled={busy} onClick={() => dialog.current.close()}>Pay later</button>
          <button type="button" className="link" disabled={busy} onClick={() => pay(false)}>Try a failed payment</button>
        </div>
      </form>
    </dialog>
  );
}
