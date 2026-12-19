import { CircleCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { clock, dayOf, formatSlot, formatTime } from '../Bits.jsx';
import DemoPay from '../DemoPay.jsx';
import Heading from '../Heading.jsx';
import { useAction, useLoad, useNow } from '../hooks.js';
import { newRequestId } from './Checkout.jsx';

const statusText = { requested: 'Waiting for the restaurant', confirmed: 'Confirmed', declined: 'Declined', cancelled: 'Cancelled' };
const isWaiting = (b, now) => b.status === 'requested' && Date.parse(b.starts_at) > now;
const label = (b, now) => (b.status === 'requested' && !isWaiting(b, now) ? 'Not answered' : statusText[b.status]);
const guestsText = (n) => `${n} ${n === 1 ? 'guest' : 'guests'}`;

/** The "Book a table" part of a restaurant page. */
export function BookTable({ restaurant }) {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const [slots, setSlots] = useState(null);
  const [form, setForm] = useState({ startsAt: '', guests: 2, note: '' });
  const [booked, setBooked] = useState(false);
  const { busy, error, run } = useAction();
  if (!restaurant.taking_orders) return null;
  if (!user) return <p className="book-table"><Link to="/login" state={{ from: pathname }}>Log in to book a table</Link></p>;
  if (booked) return <p className="book-table" role="status">Table requested. {restaurant.name} will confirm it soon. See it in <Link to="/dining">Dining</Link>.</p>;

  const open = () => run(async () => {
    const list = await api(`/bookings/slots?restaurantId=${restaurant.id}`);
    if (!list.length) throw new Error('No tables are left to book this week.');
    setSlots(list);
    setForm((f) => ({ ...f, startsAt: list[0] }));
  });
  if (!slots) {
    return (
      <p className="book-table">
        <button className="button secondary" disabled={busy} onClick={open}>Book a table</button>
        {user.role === 'customer' && <Link className="button secondary" to={`/restaurants/${restaurant.id}/pay`}>Pay bill</Link>}
        {error && <span className="error" role="alert"> {error}</span>}
      </p>
    );
  }

  const set = (key) => (e) => setForm({ ...form, [key]: key === 'guests' ? Number(e.target.value) : e.target.value });
  const submit = async (event) => {
    event.preventDefault();
    if (await run(() => api('/bookings', { method: 'POST', body: { restaurantId: restaurant.id, ...form } }))) setBooked(true);
  };
  const days = [...new Set(slots.map(dayOf))];
  return (
    <form className="book-table panel" onSubmit={submit}>
      <h2>Book a table</h2>
      <div className="pair">
        <label className="field"><span>Day</span>
          <select value={dayOf(form.startsAt)} onChange={(e) => setForm({ ...form, startsAt: slots.find((s) => dayOf(s) === e.target.value) })}>{days.map((day) => <option key={day}>{day}</option>)}</select>
        </label>
        <label className="field"><span>Time</span>
          <select value={form.startsAt} onChange={set('startsAt')}>{slots.filter((s) => dayOf(s) === dayOf(form.startsAt)).map((s) => <option key={s} value={s}>{clock(s)}</option>)}</select>
        </label>
      </div>
      <div className="pair">
        <label className="field"><span>Guests</span>
          <select value={form.guests} onChange={set('guests')}>{Array.from({ length: 20 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select>
        </label>
        <label className="field"><span>Note (optional)</span><input value={form.note} maxLength={150} placeholder="A birthday, a high chair…" onChange={set('note')} /></label>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="button" disabled={busy}>{busy ? 'Booking…' : 'Request this table'}</button>
    </form>
  );
}

/** "Paid at the table" receipts, newest first. */
function DiningBills() {
  const { data: bills } = useLoad('/dining-bills');
  if (!bills?.length) return null;
  return (
    <>
      <h2>Bills you paid</h2>
      <ul className="lines">
        {bills.map((b) => (
          <li key={b.id}>
            <span className="grow"><Link to={`/restaurants/${b.restaurant_id}`}><strong>{b.restaurant_name}</strong></Link>, {b.restaurant_area}<br /><small>Bill #{b.id}, {formatTime(b.created_at)}. You saved ₹{b.discount + b.gold_discount}</small></span>
            <strong>₹{b.paid}</strong>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Paying the bill at the restaurant's table, with the dining discount. */
export function PayBill() {
  const { id } = useParams();
  const [amount, setAmount] = useState('');
  const [typed, setTyped] = useState('');
  const [paying, setPaying] = useState(false);
  const [paid, setPaid] = useState(null);
  const [requestId] = useState(newRequestId);
  const { busy, error, run } = useAction();
  // The bill is worked out by the server a moment after typing stops.
  useEffect(() => { const timer = setTimeout(() => setAmount(typed), 300); return () => clearTimeout(timer); }, [typed]);
  const valid = /^\d+$/.test(amount) && Number(amount) >= 100 && Number(amount) <= 20000;
  const { data, error: loadError } = useLoad(`/dining-bills/quote?restaurantId=${encodeURIComponent(id)}${valid ? `&amount=${amount}` : ''}`);

  if (paid) {
    return (
      <div className="receipt" role="status">
        <CircleCheck size={48} aria-hidden />
        <Heading>Paid ₹{paid.paid}</Heading>
        <p>at <strong>{paid.restaurant_name}</strong></p>
        <dl className="bill">
          <dt>Bill #{paid.id}</dt><dd>{clock(paid.created_at)}</dd>
          <dt>Bill amount</dt><dd>₹{paid.amount}</dd>
          <dt>Dining discount</dt><dd className="saving">−₹{paid.discount}</dd>
          {paid.gold_discount > 0 && <><dt>Tomato Gold</dt><dd className="saving">−₹{paid.gold_discount}</dd></>}
        </dl>
        <p>Show this screen to the staff.</p>
        <Link className="button secondary" to="/dining">Done</Link>
      </div>
    );
  }
  if (!data) return loadError ? <div className="notice"><p className="error" role="alert">{loadError}</p><Link to="/dining">Back to Dining</Link></div> : <p role="status">Loading…</p>;

  const { restaurant: r, dining, bill } = data;
  const pay = (from) => api('/dining-bills', { method: 'POST', body: { restaurantId: r.id, amount: bill.amount, toPay: bill.to_pay, from, requestId } }).then(setPaid);
  const ready = bill && valid && String(bill.amount) === typed && r.is_open;
  return (
    <div className="pay-bill">
      <div className="pay-head">
        <img src={r.image} alt="" width="96" height="72" />
        <div><Heading>Pay bill</Heading><p><strong>{r.name}</strong>, {r.area}</p></div>
      </div>
      {!r.is_open && <p className="error" role="alert">{r.name} is closed now. Pay the staff directly.</p>}
      <p className="deal-hint">{dining.percent}% off up to ₹{dining.max_discount} when you pay through Tomato{data.is_gold ? `, and ${dining.gold_percent}% more with Gold` : ''}.</p>
      <label className="field"><span>Bill amount (₹)</span>
        <input type="number" inputMode="numeric" min={dining.min} max={dining.max} value={typed} placeholder={`${dining.min} to ${dining.max}`} onChange={(e) => setTyped(e.target.value)} />
      </label>
      {bill && valid && (
        <dl className="bill">
          <dt>Bill amount</dt><dd>₹{bill.amount}</dd>
          <dt>Dining discount</dt><dd className="saving">−₹{bill.discount}</dd>
          {bill.gold_discount > 0 && <><dt>Tomato Gold</dt><dd className="saving">−₹{bill.gold_discount}</dd></>}
          <dt className="total">To pay</dt><dd className="total">₹{bill.to_pay}</dd>
          {bill.gold_could_save > 0 && <dt className="gold-note"><Link to="/gold">Tomato Gold</Link> would save you ₹{bill.gold_could_save} more</dt>}
        </dl>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <p className="actions">
        <button className="button" disabled={!ready || busy} onClick={() => run(() => pay('wallet'))}>Pay {bill && valid ? `₹${bill.to_pay} ` : ''}from wallet</button>
        {data.can_pay_demo && <button className="button secondary" disabled={!ready || busy} onClick={() => setPaying(true)}>Pay another way</button>}
      </p>
      <p><small>Wallet balance ₹{data.balance}</small></p>
      {paying && <DemoPay amount={bill.to_pay} what={`Bill at ${r.name}`} onPay={() => pay('demo')} onClose={() => setPaying(false)} />}
    </div>
  );
}

/** The customer's table bookings. */
export function Dining() {
  const { data: bookings, error, reload } = useLoad('/bookings');
  const { data: restaurants } = useLoad('/restaurants');
  const action = useAction();
  const now = useNow();
  const cancel = (b) => {
    if (window.confirm(`Cancel your table at ${b.restaurant_name}?`)) action.run(() => api(`/bookings/${b.id}/cancel`, { method: 'POST' }).then(reload));
  };
  return (
    <>
      <Heading>Dining</Heading>
      {(error || action.error) && <p className="error" role="alert">{error || action.error}</p>}
      {!bookings && !error && <p role="status">Loading bookings…</p>}
      {bookings?.length === 0 && <p>You have no table bookings yet.</p>}
      <ul className="lines">
        {bookings?.map((b) => (
          <li key={b.id}>
            <span className="grow">
              <Link to={`/restaurants/${b.restaurant_id}`}><strong>{b.restaurant_name}</strong></Link>, {b.restaurant_area}<br />
              <small>{formatSlot(b.starts_at)}, {guestsText(b.guests)}{['requested', 'confirmed'].includes(b.status) && `. Booking code ${b.code}`}</small>
            </span>
            <span className={`status ${b.status}`}>{label(b, now)}</span>
            {['requested', 'confirmed'].includes(b.status) && Date.parse(b.starts_at) > now && <button className="link" disabled={action.busy} onClick={() => cancel(b)}>Cancel</button>}
          </li>
        ))}
      </ul>
      <DiningBills />
      <h2>Book a table</h2>
      <p>Open a restaurant and choose <strong>Book a table</strong>. Show your booking code when you arrive. Eating there? Choose <strong>Pay bill</strong> to get money off.</p>
      <ul className="dine-list">{restaurants?.filter((r) => r.taking_orders).map((r) => <li key={r.id}><Link to={`/restaurants/${r.id}`}>{r.name}</Link> <small>{r.area}, ₹{r.cost_for_two} for two</small></li>)}</ul>
    </>
  );
}

/** The restaurant's table bookings, to confirm or decline. */
export function KitchenBookings() {
  const { data: bookings, error, reload } = useLoad('/kitchen/bookings');
  const action = useAction();
  const now = useNow();
  const answer = (b, choice) => action.run(() => api(`/kitchen/bookings/${b.id}/${choice}`, { method: 'POST' }).then(reload));
  return (
    <>
      <Heading>Table bookings</Heading>
      {(error || action.error) && <p className="error" role="alert">{error || action.error}</p>}
      {!bookings && !error && <p role="status">Loading bookings…</p>}
      {bookings?.length === 0 && <p>Table bookings appear here when customers ask for one.</p>}
      <ul className="lines">
        {bookings?.map((b) => (
          <li key={b.id}>
            <span className="grow">
              <strong>{formatSlot(b.starts_at)}</strong>, {guestsText(b.guests)} for {b.customer_name}<br />
              <small>Code {b.code}{b.note && `. “${b.note}”`}</small>
            </span>
            {isWaiting(b, now)
              ? <span className="row actions"><button className="button" disabled={action.busy} onClick={() => answer(b, 'confirm')}>Confirm</button><button className="link" disabled={action.busy} onClick={() => answer(b, 'decline')}>Decline</button></span>
              : <span className={`status ${b.status}`}>{label(b, now)}</span>}
          </li>
        ))}
      </ul>
    </>
  );
}

/** Bills customers paid at the table through Tomato, so staff can check a receipt. */
export function KitchenBills() {
  const { data, error } = useLoad('/kitchen/bills');
  return (
    <>
      <Heading>Dining bills</Heading>
      {error && <p className="error" role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading bills…</p>}
      {data && (
        <>
          <p className="earnings"><span>Paid today <strong>{data.today.bills}</strong></span><span>Yours today, after the {data.percent}% dining discount <strong>₹{data.today.takings}</strong></span></p>
          {data.bills.length === 0 && <p>When customers pay their bill through Tomato, it shows here. Check the bill number and amount on their screen.</p>}
          <ul className="lines">
            {data.bills.map((b) => (
              <li key={b.id}>
                <span className="grow"><strong>Bill #{b.id}</strong>, {b.customer_name}<br /><small>{formatTime(b.created_at)}</small></span>
                <strong>₹{b.amount}</strong>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
