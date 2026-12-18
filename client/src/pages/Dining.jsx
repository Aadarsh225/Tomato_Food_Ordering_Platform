import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { clock, dayOf, formatSlot } from '../Bits.jsx';
import Heading from '../Heading.jsx';
import { useAction, useLoad, useNow } from '../hooks.js';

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
  if (!slots) return <p className="book-table"><button className="button secondary" disabled={busy} onClick={open}>Book a table</button>{error && <span className="error" role="alert"> {error}</span>}</p>;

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
      <h2>Book a table</h2>
      <p>Open a restaurant and choose <strong>Book a table</strong>. Show your booking code when you arrive.</p>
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
