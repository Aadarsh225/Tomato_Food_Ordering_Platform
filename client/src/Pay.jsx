import { useEffect, useRef } from 'react';
import { api } from './api.js';
import { useAction } from './hooks.js';

const SCRIPT = 'https://checkout.razorpay.com/v1/checkout.js';

/** Razorpay's own script, which it requires to be loaded from its site. */
function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = Object.assign(document.createElement('script'), { src: SCRIPT, onload: resolve });
    script.onerror = () => { script.remove(); reject(new Error('The payment window could not be opened. Check your connection and try again.')); };
    document.head.append(script);
  });
}

/** Opens Razorpay for an order that is waiting for its payment, at once when the customer has just ordered. */
export default function Pay({ order, startNow, reload }) {
  const { busy, error, run } = useAction();
  const started = useRef(false);

  const pay = () => run(async () => {
    const { paid, ...options } = await api(`/orders/${order.id}/payment`, { method: 'POST' });
    if (paid) return reload();
    await loadRazorpay();
    const payment = await new Promise((resolve) => {
      new window.Razorpay({ ...options, name: 'Tomato', description: `Order #${order.id} from ${order.restaurant_name}`, theme: { color: '#d8321f' }, handler: resolve, modal: { ondismiss: () => resolve(null) } }).open();
    });
    if (payment) await api(`/orders/${order.id}/payment/confirm`, { method: 'POST', body: { paymentId: payment.razorpay_payment_id, signature: payment.razorpay_signature } });
    await reload();
  });
  useEffect(() => {
    if (!startNow || started.current) return;
    started.current = true;
    pay();
  }, []);

  return (
    <div className="pay">
      <p>Pay within 15 minutes, and the restaurant will get your order.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="button" disabled={busy} onClick={pay}>{busy ? 'Waiting for the payment…' : `Pay ₹${order.total}`}</button>
    </div>
  );
}
