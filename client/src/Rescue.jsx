import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from './api.js';
import { useAction, useLoad, useNow } from './hooks.js';

function RescueCard({ rescue: o, now }) {
  const navigate = useNavigate();
  const [addressId, setAddressId] = useState(o.addresses[0].id);
  const { busy, error, run } = useAction();
  const minutes = Math.max(1, Math.round((Date.parse(o.rescue_until) - now) / 60_000));
  const claim = () => run(async () => {
    const { id } = await api(`/rescue/${o.id}/claim`, { method: 'POST', body: { addressId } });
    navigate(`/orders/${id}`);
  });
  return (
    <li>
      <img src={o.restaurant_image} alt="" width="640" height="480" />
      <div>
        <h3><Link to={`/restaurants/${o.restaurant_id}`}>{o.restaurant_name}</Link></h3>
        <p>{o.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</p>
        <p className="rescue-price"><strong>₹{o.rescue_price}</strong> <s aria-label={`was ₹${o.subtotal}`}>₹{o.subtotal}</s> <span>{minutes} min left</span></p>
        {o.addresses.length > 1 && (
          <label className="field"><span>Deliver to</span>
            <select value={addressId} onChange={(e) => setAddressId(Number(e.target.value))}>{o.addresses.map((a) => <option key={a.id} value={a.id}>{a.label}, {a.line}</option>)}</select>
          </label>
        )}
        <button className="button" disabled={busy} onClick={claim}>{busy ? 'Claiming…' : `Claim for ₹${o.rescue_price}`}</button>
        {error && <p className="error" role="alert">{error}</p>}
      </div>
    </li>
  );
}

/** Food cancelled after cooking began, near the customer, for a few minutes. Hidden when there is none. */
export default function RescueShelf() {
  const { data } = useLoad('/rescue');
  const now = useNow();
  const open = (data ?? []).filter((o) => Date.parse(o.rescue_until) > now);
  if (!open.length) return null;
  return (
    <section className="shelf rescue">
      <h2>Food Rescue</h2>
      <p>Someone cancelled after the food was cooked. Get it at half price, delivery and taxes included, before it goes to waste. Paid in cash on delivery.</p>
      <ul>{open.map((o) => <RescueCard key={o.id} rescue={o} now={now} />)}</ul>
    </section>
  );
}
