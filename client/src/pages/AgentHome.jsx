import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { formatTime, statusLabels } from '../Bits.jsx';
import { formatKm, hasPin } from '../geo.js';
import Heading from '../Heading.jsx';
import PinPicker from '../PinPicker.jsx';
import { useLiveReload } from '../live.jsx';
import { Rating } from '../Ratings.jsx';
import { useSharing } from '../sharing.js';
import TrackMap from '../TrackMap.jsx';

function Pending() {
  const { user, refresh } = useAuth();
  const [message, setMessage] = useState('');
  const check = () => refresh()
    .then(() => setMessage('Your application is still being reviewed.'))
    .catch((err) => setMessage(err.message));
  return (
    <>
      <Heading>Thanks, {user.name.split(' ')[0]}. Your application is in review.</Heading>
      <p>You can take orders once an admin approves your account.</p>
      <button className="button" onClick={check}>Check status</button>
      <p role="status">{message}</p>
    </>
  );
}

const paymentText = (o) => (o.payment_method === 'cod' ? `Collect ₹${o.total} in cash` : 'Already paid, nothing to collect');

/** Counts down from the seconds the server said were left, so a wrong clock on this device does not matter. */
function Countdown({ seconds, total }) {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    const end = performance.now() + seconds * 1000;
    const update = () => setLeft(Math.max(0, (end - performance.now()) / 1000));
    update();
    const timer = setInterval(update, 250);
    return () => clearInterval(timer);
  }, [seconds]);
  return (
    <div className="countdown">
      <p>{left > 0 ? <>Answer in <strong>{Math.ceil(left)} s</strong>, or it goes to another agent</> : 'Time is up. Passing it to another agent…'}</p>
      <progress aria-hidden max={total} value={left} />
    </div>
  );
}

/** Where the agent is while waiting, so the nearest orders come to them first. */
function WaitingPlace({ position, busy, act }) {
  const [editing, setEditing] = useState(false);
  const [pin, setPin] = useState(null);
  if (!editing) {
    return (
      <p className="waiting-place">
        {position ? 'Nearby orders are offered to you first.' : 'Set your location to be offered nearby orders first.'}{' '}
        <button className="link" onClick={() => { setPin(position); setEditing(true); }}>{position ? 'Change my location' : 'Set my location'}</button>
      </p>
    );
  }
  return (
    <div className="edit-form">
      <PinPicker label="Where are you waiting?" hint="Use your current location, or move the map until the pin is where you are." value={pin} onChange={setPin} />
      <p>Admins can see this while you are online. It is removed when you go offline.</p>
      <div className="row">
        <button className="button" disabled={busy || !pin} onClick={() => act('/agent/position', pin, 'PUT').then((ok) => { if (ok) setEditing(false); })}>Save location</button>
        <button className="link" onClick={() => setEditing(false)}>Cancel</button>
      </div>
    </div>
  );
}

function Offer({ offer: o, busy, act }) {
  return (
    <li className="job">
      <div className="job-head"><h3>{o.restaurant_name}</h3><strong>Earn ₹{o.earning}</strong></div>
      {o.is_direct && <p className="direct">Offered to you by the admin</p>}
      {o.seconds_left !== null && <Countdown seconds={o.seconds_left} total={o.seconds_total} />}
      <p>{o.restaurant_area} to {o.area}{o.distance_km !== null && `, ${formatKm(o.distance_km)} trip`}</p>
      {o.pickup_km !== null && <p>The restaurant is {formatKm(o.pickup_km)} from you</p>}
      <p>{o.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</p>
      <p>{paymentText(o)} · {statusLabels[o.status]}</p>
      <div className="row actions">
        <button className="button" disabled={busy} aria-label={`Accept order from ${o.restaurant_name}`} onClick={() => act(`/agent/orders/${o.id}/accept`)}>Accept</button>
        <button className="button secondary" disabled={busy} aria-label={`Reject order from ${o.restaurant_name}`} onClick={() => act(`/agent/orders/${o.id}/reject`)}>Reject</button>
      </div>
    </li>
  );
}

function LiveLocation({ delivery: d }) {
  const { position, mode, error, start, stop } = useSharing(d);
  const going = d.status === 'picked_up' ? 'the customer' : 'the restaurant';
  return (
    <div className="sharing">
      <TrackMap tracking={d.tracking} agent={position ?? d.tracking.agent} />
      {error && <p className="error" role="alert">{error}</p>}
      {mode
        ? (
          <div className="row">
            <p role="status">{mode === 'demo' ? `Demo ride to ${going}. It runs faster than a real trip.` : 'Sharing your live location. Keep this page open and your screen on.'}</p>
            <button className="button secondary" onClick={stop}>Stop</button>
          </div>
        ) : (
          <>
            <p>The customer and admins can see where you are until you stop sharing or the delivery ends.</p>
            <div className="row actions">
              <button className="button secondary" onClick={() => start('gps')}>Share my live location</button>
              <button className="button secondary" onClick={() => start('demo')}>Demo ride to {going}</button>
            </div>
          </>
        )}
    </div>
  );
}

function Delivery({ delivery: d, busy, act }) {
  const map = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(hasPin(d) ? `${d.lat},${d.lng}` : `${d.address}, ${d.area}, Bhubaneswar`)}`;
  const deliver = (event) => {
    event.preventDefault();
    act(`/agent/orders/${d.id}/deliver`, { code: new FormData(event.currentTarget).get('code') });
  };
  return (
    <section className="job current">
      <div className="job-head"><h2>Order #{d.id}</h2><strong>Earn ₹{d.agent_earning}</strong></div>
      <dl className="details">
        <dt>Pick up from</dt><dd>{d.restaurant_name}, {d.restaurant_area}</dd>
        <dt>Items</dt><dd>{d.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</dd>
        <dt>Deliver to</dt><dd>{d.address}, {d.area}<br /><a href={map} target="_blank" rel="noreferrer">Open in Google Maps</a></dd>
        <dt>Customer</dt><dd>{d.customer_name}, <a href={`tel:+91${d.customer_phone}`}>{d.customer_phone}</a></dd>
        {d.note && <><dt>Note</dt><dd>{d.note}</dd></>}
        <dt>Payment</dt><dd><strong>{paymentText(d)}</strong></dd>
      </dl>
      {d.tracking && <LiveLocation key={d.id} delivery={d} />}
      {['confirmed', 'preparing'].includes(d.status) && <p role="status">The kitchen is still working on this order. You can pick it up once it is ready.</p>}
      {d.status === 'ready' && <button className="button" disabled={busy} onClick={() => act(`/agent/orders/${d.id}/pickup`)}>I have picked it up</button>}
      {d.status === 'picked_up' && (d.code_locked
        ? <p>An admin needs to complete this delivery because the code was entered wrongly too many times.</p>
        : (
          <form className="code-form" onSubmit={deliver}>
            <label className="field">
              <span>Delivery code</span>
              <input name="code" required inputMode="numeric" autoComplete="off" pattern="[0-9]{4}" maxLength={4} title="4-digit code" />
              <small>Ask the customer for the 4-digit code after you hand over the food.</small>
            </label>
            <button className="button" disabled={busy}>Complete delivery</button>
          </form>
        ))}
    </section>
  );
}

function Dashboard() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  // Kept apart from action errors, so it clears by itself once the connection is back.
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const request = ++latest.current;
    try {
      const next = await api('/agent');
      if (request !== latest.current) return;
      setData(next);
      setLoadError('');
    } catch (err) {
      if (request === latest.current) setLoadError(err.message);
    }
  }, []);

  useEffect(() => {
    load();
    return () => { latest.current++; };
  }, [load]);
  useLiveReload(load);

  async function act(path, body, method = 'POST') {
    setBusy(true);
    setError('');
    let problem = '';
    try { await api(path, { method, body }); } catch (err) { problem = err.message; }
    // Reload even after a failure: it usually means the order has changed.
    await load();
    setError(problem);
    setBusy(false);
    return !problem;
  }

  if (!data) return loadError ? <p className="notice error" role="alert">{loadError}</p> : <p className="notice" role="status">Loading…</p>;
  const { is_online: online, rating, position, delivery, offers, history, earnings } = data;
  return (
    <div className="agent">
      <div className="agent-head">
        <Heading>{online ? 'You’re online' : 'You’re offline'}</Heading>
        <button className={online ? 'button secondary' : 'button'} disabled={busy} onClick={() => act('/agent/online', { online: !online }, 'PUT')}>
          {online ? 'Go offline' : 'Go online'}
        </button>
      </div>
      <p className="earnings">
        <span>Today <strong>₹{earnings.today}</strong> from {earnings.today_deliveries} {earnings.today_deliveries === 1 ? 'delivery' : 'deliveries'}</span>
        <span>All time <strong>₹{earnings.total}</strong> from {earnings.deliveries}</span>
        {rating !== null && <span>Your rating <Rating value={rating} /></span>}
      </p>
      {(error || loadError) && <p className="error" role="alert">{error || loadError}</p>}

      {delivery ? <Delivery delivery={delivery} busy={busy} act={act} /> : (
        <section>
          <h2>New orders</h2>
          {!online && <p>Go online to receive orders.</p>}
          {online && <WaitingPlace position={position} busy={busy} act={act} />}
          {online && offers.length === 0 && <p role="status">No orders right now. New ones appear here on their own.</p>}
          <ul className="jobs">{offers.map((o) => <Offer key={o.id} offer={o} busy={busy} act={act} />)}</ul>
        </section>
      )}

      <section>
        <h2>Recent deliveries</h2>
        {history.length === 0 && <p>Your completed deliveries will be listed here.</p>}
        <ul className="lines">
          {history.map((h) => (
            <li key={h.id}><span className="grow">{h.restaurant_name} to {h.area}<br /><small>#{h.id}, {formatTime(h.delivered_at)}</small></span><span className="amount">₹{h.agent_earning}</span></li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export default function AgentHome() {
  const { user } = useAuth();
  return user.status === 'active' ? <Dashboard /> : <Pending />;
}
