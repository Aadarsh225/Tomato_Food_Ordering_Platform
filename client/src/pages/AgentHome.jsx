import { Coffee } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { clock, formatSlot, formatTime, paymentText, statusLabels } from '../Bits.jsx';
import { BICYCLE_MAX_KM, formatKm } from '../geo.js';
import BusyAreas from '../BusyAreas.jsx';
import Delivery from '../Delivery.jsx';
import DemoPay from '../DemoPay.jsx';
import Heading from '../Heading.jsx';
import { DocumentList } from './AgentDocuments.jsx';
import PinPicker from '../PinPicker.jsx';
import { useLiveReload } from '../live.jsx';
import { COMPLIMENTS, Rating } from '../Ratings.jsx';
import { useLoad } from '../hooks.js';

function Pending() {
  const { user, refresh } = useAuth();
  const [message, setMessage] = useState('');
  const check = () => refresh()
    .then(() => setMessage('Your application is still being reviewed.'))
    .catch((err) => setMessage(err.message));
  return (
    <>
      <Heading>Thanks, {user.name.split(' ')[0]}. Your application is in review.</Heading>
      {user.vehicle === 'Bicycle'
        ? <p>You can take orders once an admin approves your account. You ride a bicycle, so no driving licence or registration is needed.</p>
        : <p>You can take orders once an admin approves your account. Upload your driving licence and vehicle registration (RC) below, so we can check them.</p>}
      <button className="button" onClick={check}>Check status</button>
      <p role="status">{message}</p>
      {user.vehicle !== 'Bicycle' && <DocumentList />}
    </>
  );
}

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
      {o.tip > 0 && <p>Includes a ₹{o.tip} tip</p>}
      {o.scheduled_for && <p className="booked">Deliver at {formatSlot(o.scheduled_for)}</p>}
      {o.is_direct && <p className="direct">Offered to you by the admin</p>}
      {o.seconds_left !== null && <Countdown seconds={o.seconds_left} total={o.seconds_total} />}
      <p>{o.restaurant_area} to {o.area}{o.distance_km !== null && `, ${formatKm(o.distance_km)} trip`}</p>
      {o.pickup_km !== null && <p>The restaurant is {formatKm(o.pickup_km)} from you</p>}
      <p>{o.items.filter((i) => i.ran_out !== 'removed').map((i) => `${i.quantity} × ${i.name}`).join(', ')}</p>
      <p>{paymentText(o)} · {statusLabels[o.status]}{o.status === 'preparing' && o.ready_by && `, ready around ${clock(o.ready_by)}`}</p>
      <div className="row actions">
        <button className="button" disabled={busy} aria-label={`Accept order from ${o.restaurant_name}`} onClick={() => act(`/agent/orders/${o.id}/accept`)}>Accept</button>
        <button className="button secondary" disabled={busy} aria-label={`Reject order from ${o.restaurant_name}`} onClick={() => act(`/agent/orders/${o.id}/reject`)}>Reject</button>
      </div>
    </li>
  );
}

/** A second ready order from the same restaurant, offered just after a pickup, delivered once the first is done. */
function TripOffer({ offer: o, busy, act }) {
  return (
    <section className="job trip-offer" aria-label="Take a second order">
      <div className="job-head"><h2>Take one more on this trip?</h2><strong>Earn ₹{o.earning} more</strong></div>
      <p>Order #{o.id} to {o.area} is ready at the counter now. You deliver it after this one{o.detour_km >= 0.1 ? `, about ${formatKm(o.detour_km)} out of your way` : ', on your way'}.</p>
      <p>{paymentText(o)}</p>
      <div className="row actions">
        <button className="button" disabled={busy} onClick={() => act(`/agent/orders/${o.id}/add-to-trip`)}>Take it along</button>
        <button className="button secondary" disabled={busy} onClick={() => act(`/agent/orders/${o.id}/reject`)}>No thanks</button>
      </div>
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
  const { is_online: online, rating, position, delivery, offers, history, earnings, incentives, cash, shift } = data;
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
      <Compliments />
      <HelpButton help={data.help} busy={busy} act={act} />
      <Incentives incentives={incentives} />
      <p className="shift-note">{shift ? <>You are on the <strong>{shift.label.toLowerCase()} shift</strong> until {hourText(shift.to)}, so you are offered orders first. <Link to="/agent/shifts">Your shifts</Link></> : <><Link to="/agent/shifts">Book a shift</Link> to be offered orders first.</>} <Link to="/agent/documents">Your documents</Link></p>
      <Vehicle online={online} busy={busy || Boolean(delivery)} act={act} />
      {online && !delivery && <Break until={data.break_until} onEnd={load} busy={busy} act={act} />}
      <CashInHand cash={cash} onDeposit={load} />
      {(error || loadError) && <p className="error" role="alert">{error || loadError}</p>}

      {delivery && data.next_stop && <p className="next-stop" role="status">Next stop after this: order #{data.next_stop.id} for {data.next_stop.customer_name} in {data.next_stop.area}. It is with you already.</p>}
      {delivery && data.trip_offer && <TripOffer offer={data.trip_offer} busy={busy} act={act} />}
      {delivery ? <Delivery delivery={delivery} busy={busy} act={act} /> : (
        <section>
          <h2>New orders</h2>
          {!online && <p>Go online to receive orders.</p>}
          {online && <WaitingPlace position={position} busy={busy} act={act} />}
          {online && !data.break_until && offers.length === 0 && <p role="status">No orders right now. New ones appear here on their own.</p>}
          <ul className="jobs">{offers.map((o) => <Offer key={o.id} offer={o} busy={busy} act={act} />)}</ul>
          {online && <BusyAreas />}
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

const money = (n) => `₹${n.toLocaleString('en-IN')}`;

/** A 15 or 30 minute break while online, with no new orders until it ends. Reloads by itself when it is over. */
function Break({ until, onEnd, busy, act }) {
  useEffect(() => {
    if (!until) return undefined;
    const timer = setTimeout(onEnd, Math.max(0, new Date(until) - Date.now()) + 1000);
    return () => clearTimeout(timer);
  }, [until, onEnd]);
  if (until) {
    return (
      <p className="break-note on" role="status">
        <Coffee size={17} aria-hidden /> On a break until {clock(until)}. You are offered no orders until then.{' '}
        <button className="link" disabled={busy} onClick={() => act('/agent/break', undefined, 'DELETE')}>End break now</button>
      </p>
    );
  }
  return (
    <p className="break-note">
      <Coffee size={17} aria-hidden /> Take a break:{' '}
      {[15, 30].map((minutes) => <button key={minutes} className="button secondary" disabled={busy} onClick={() => act('/agent/break', { minutes }, 'PUT')}>{minutes} minutes</button>)}
    </p>
  );
}

/** What the agent rides, which decides how far their trips can be. It can be changed while offline. */
function Vehicle({ online, busy, act }) {
  const { user, refresh } = useAuth();
  const change = (event) => act('/agent/vehicle', { vehicle: event.target.value }, 'PUT').then((ok) => ok && refresh());
  return (
    <p className="shift-note">
      {user.vehicle === 'Bicycle' ? `On a bicycle, you are offered trips of up to ${BICYCLE_MAX_KM} km.` : `You ride a ${user.vehicle.toLowerCase()}.`}{' '}
      {online ? 'Go offline to change your vehicle.' : (
        <label className="inline-field">Change vehicle{' '}
          <select value={user.vehicle} disabled={busy} onChange={change}><option>Bicycle</option><option>Scooter</option><option>Motorcycle</option></select>
        </label>
      )}
    </p>
  );
}

/** Cash collected at the door. Past the limit, cash orders stop until it is deposited. */
function CashInHand({ cash: { in_hand: amount, limit }, onDeposit }) {
  const [paying, setPaying] = useState(false);
  if (amount <= 0) return null;
  const full = amount >= limit;
  return (
    <section className={full ? 'cash full' : 'cash'} aria-label="Cash in hand">
      <p><strong>Cash in hand: {money(amount)}</strong><br />
        {full ? `You have reached the ${money(limit)} limit, so you are not offered cash orders. Deposit it to get them again.`
          : `Deposit it before it reaches ${money(limit)} to keep getting cash orders.`}</p>
      <button className={full ? 'button' : 'button secondary'} onClick={() => setPaying(true)}>Deposit {money(amount)}</button>
      {paying && <DemoPay amount={amount} what="Deposit cash from your deliveries" onPay={() => api('/agent/cash/deposit', { method: 'POST' }).then(onDeposit)} onClose={() => setPaying(false)} />}
    </section>
  );
}

const hourText = (h) => `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`;

/** Today's goals with a progress bar, and the rush-hour pay. */
function Incentives({ incentives: { done, goals, peak } }) {
  const next = goals.find((g) => !g.reached);
  return (
    <section className="incentives" aria-label="Bonuses">
      {peak.amount > 0 && (
        <p className={peak.until ? 'rush now' : 'rush'}>
          {peak.until
            ? <><strong>Rush hour:</strong> +₹{peak.amount} on every delivery until {hourText(peak.until)}</>
            : <>Rush hours {peak.hours.map(([from, to]) => `${hourText(from)} to ${hourText(to)}`).join(' and ')}: +₹{peak.amount} on every delivery</>}
        </p>
      )}
      <div className="goal">
        <p>{next ? <>Finish <strong>{next.deliveries} deliveries</strong> today to earn <strong>₹{next.bonus}</strong> extra</> : <strong>All of today’s goals reached. Well done!</strong>}</p>
        {next && <progress max={next.deliveries} value={done} aria-label={`${done} of ${next.deliveries} deliveries`} />}
        <ul>{goals.map((g) => <li key={g.deliveries} className={g.reached ? 'reached' : ''}>{g.reached ? '✓ ' : ''}{g.deliveries} deliveries: ₹{g.bonus}</li>)}</ul>
      </div>
    </section>
  );
}

/** Where the phone is, quickly, or nothing: asking for help must not wait on a slow or refused location. */
const placeNow = () => new Promise((resolve) => {
  if (!navigator.geolocation) return resolve({});
  navigator.geolocation.getCurrentPosition(({ coords }) => resolve({ lat: coords.latitude, lng: coords.longitude }), () => resolve({}), { enableHighAccuracy: true, timeout: 5000, maximumAge: 30_000 });
});

/** The emergency button. Tomato's admin and support staff are alerted at once and see where the agent is. */
function HelpButton({ help, busy, act }) {
  const [sending, setSending] = useState(false);
  if (help) {
    return (
      <section className="help-sent" role="alert">
        <h2>Help is on the way</h2>
        <p>Tomato's team has been alerted with your location and will call you. If you are in danger, call the police on <a href="tel:112">112</a>.</p>
        <button className="button secondary" disabled={busy} onClick={() => act('/agent/help/safe')}>I'm safe now</button>
      </section>
    );
  }
  const ask = async () => {
    if (!confirm('Alert Tomato\'s team that you need help? They will call you right away.')) return;
    setSending(true);
    await act('/agent/help', await placeNow());
    setSending(false);
  };
  return <p className="help-row"><button className="button" disabled={busy || sending} onClick={ask}>{sending ? 'Alerting…' : 'I need help'}</button></p>;
}

/** What customers praised the agent for in the last 90 days. Left out until there is something. */
function Compliments() {
  const { data } = useLoad('/agent/compliments');
  if (!data?.length) return null;
  return (
    <p className="agent-compliments"><strong>Customers said, in the last 90 days:</strong> {data.map((c) => `${COMPLIMENTS[c.kind] ?? c.kind} ×${c.count}`).join(' · ')}</p>
  );
}

export default function AgentHome() {
  const { user } = useAuth();
  return user.status === 'active' ? <Dashboard /> : <Pending />;
}
