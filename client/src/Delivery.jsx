import { Camera, Navigation } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNow } from './hooks.js';
import { api } from './api.js';
import Chat from './Chat.jsx';
import { uploadPhoto } from './PhotoInput.jsx';
import { cleanPhoto, StarInput } from './Ratings.jsx';
import { CallLink, clock, formatSlot, instructionsText, leaveAtDoor, paymentText } from './Bits.jsx';
import { formatKm, hasPin, progressAlong, rideMinutesPerKm } from './geo.js';
import { useAuth } from './auth.jsx';
import { useSharing } from './sharing.js';
import TrackMap from './TrackMap.jsx';

const OFF_ROAD_KM = 0.2;
const stepDistance = (km) => (km < 0.95 ? `${Math.max(10, Math.round(km * 100) * 10)} m` : formatKm(km));

/** Road directions for the current leg. Loaded when the leg starts and when the agent asks again. */
function useDirections(id, leg) {
  const [state, setState] = useState({});
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let stale = false;
    api(`/agent/orders/${id}/directions`)
      .then((directions) => { if (!stale) setState({ leg, directions }); })
      .catch((err) => { if (!stale) setState({ leg, error: err.message }); });
    return () => { stale = true; };
  }, [id, leg, attempt]);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...(state.leg === leg ? state : {}), reload };
}

function Directions({ directions, position, onReload }) {
  const { next, nextKm, leftKm, offRoad } = progressAlong(directions, position);
  const { steps } = directions;
  const { user } = useAuth();
  const minutes = Math.max(1, Math.ceil(leftKm * rideMinutesPerKm(user?.vehicle)));
  return (
    <div className="directions">
      {offRoad > OFF_ROAD_KM
        ? <p className="next-step">You have left this route.</p>
        : <p className="next-step">{leftKm < 0.05 ? steps.at(-1).text : <><span>In {stepDistance(nextKm)}</span> {steps[next].text}</>}</p>}
      <div className="row">
        <p>{formatKm(leftKm)} left, about {minutes} {minutes === 1 ? 'minute' : 'minutes'}</p>
        <button className="link" onClick={onReload}>Update route</button>
      </div>
      <details>
        <summary>All directions</summary>
        <ol>{steps.map((step, i) => <li key={i} aria-current={i === next ? 'step' : undefined} className={i < next ? 'done' : undefined}>{step.text}</li>)}</ol>
      </details>
    </div>
  );
}

function Guide({ delivery: d }) {
  const leg = d.status === 'picked_up' ? 'toCustomer' : 'toRestaurant';
  const going = leg === 'toCustomer' ? 'the customer' : 'the restaurant';
  const [hasMoved, setHasMoved] = useState(Boolean(d.tracking.agent));
  const { directions, error: noDirections, reload } = useDirections(d.id, leg);
  const { position, mode, error, start, stop } = useSharing(d, directions?.points);
  const here = position ?? d.tracking.agent;

  // Directions may have needed a position that was not known until now.
  useEffect(() => {
    if (!here || hasMoved) return;
    setHasMoved(true);
    if (!directions) reload();
  }, [here, hasMoved, directions, reload]);

  return (
    <div className="sharing">
      {directions && <Directions directions={directions} position={here} onReload={reload} />}
      {noDirections && <p role="status">{noDirections} <button className="link" onClick={reload}>Try again</button></p>}
      <TrackMap tracking={d.tracking} agent={here} path={directions?.points} />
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

/** Opens turn-by-turn directions with voice in Google Maps, which starts from where the phone is. */
function googleMaps({ lat, lng, text }) {
  // Only addresses saved before there were pins have none, and those were all in Bhubaneswar.
  const place = hasPin({ lat, lng }) ? `${lat},${lng}` : `${text}, Bhubaneswar`;
  return `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${encodeURIComponent(place)}`;
}

/** The agent's current delivery: where to go now, then what to do there, then the details. */
/** Food left at the door is finished with a photo of it there, for the customer and support. */
function DoorPhoto({ delivery: d, busy, act }) {
  const input = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  async function take(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    setUploading(true);
    setError('');
    try {
      await uploadPhoto(`/agent/orders/${d.id}/door-photo`, await cleanPhoto(file));
      await act(`/agent/orders/${d.id}/deliver`, {});
    } catch (err) {
      setError(err.message);
    }
    setUploading(false);
  }
  return (
    <div className="door-photo-step">
      <p>Leave the food at the door, then take a photo of it there. {d.customer_name.split(' ')[0]} will see it.</p>
      <button className="button" disabled={busy || uploading} onClick={() => input.current.click()}>
        <Camera size={17} aria-hidden /> {uploading ? 'Saving the photo…' : 'Take a photo and finish'}
      </button>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" hidden onChange={take} />
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}

const PICKUP_PROBLEMS = { kept_waiting: 'Kept me waiting', poor_packing: 'Poorly packed' };

/** Optional: how ready and well packed the order was. The restaurant sees the average in its insights. */
function PickupRating({ d, busy, act }) {
  const [rating, setRating] = useState(0);
  const [problems, setProblems] = useState([]);
  const toggle = (p) => setProblems((list) => (list.includes(p) ? list.filter((x) => x !== p) : [...list, p]));
  if (d.pickup_rating) return <p className="arrived-note">You rated the pickup {d.pickup_rating} of 5.</p>;
  return (
    <details className="pickup-rating">
      <summary>Rate the pickup from {d.restaurant_name} (optional)</summary>
      <StarInput legend="Was the food ready and well packed?" name={`pickup-${d.id}`} value={rating} onChange={setRating} />
      {rating > 0 && rating <= 3 && (
        <div className="filters" role="group" aria-label="What went wrong?">
          {Object.entries(PICKUP_PROBLEMS).map(([p, label]) => <button key={p} type="button" className="chip" aria-pressed={problems.includes(p)} onClick={() => toggle(p)}>{label}</button>)}
        </div>
      )}
      <button className="button secondary" disabled={busy || !rating} onClick={() => act(`/agent/orders/${d.id}/pickup-rating`, { rating, problems: rating <= 3 ? problems : [] })}>Send rating</button>
    </details>
  );
}

export default function Delivery({ delivery: d, busy, act }) {
  const now = useNow();
  const pickedUp = d.status === 'picked_up';
  const receiver = d.recipient_name ? { name: d.recipient_name, phone: d.recipient_phone } : { name: d.customer_name, phone: d.customer_phone };
  const stop = pickedUp
    ? { title: `Deliver to ${receiver.name}`, text: `${d.address}, ${d.area}`, lat: d.lat, lng: d.lng }
    : { title: `Pick up from ${d.restaurant_name}`, text: `${d.restaurant_name}, ${d.restaurant_area}`, lat: d.restaurant_lat, lng: d.restaurant_lng };
  const deliver = (event) => {
    event.preventDefault();
    act(`/agent/orders/${d.id}/deliver`, { code: new FormData(event.currentTarget).get('code') });
  };
  return (
    <section className="job current">
      <div className="job-head"><h2>{stop.title}</h2><strong>Earn ₹{d.agent_earning}</strong></div>
      <p>{pickedUp ? stop.text : d.restaurant_area}</p>
      {d.tip > 0 && <p>Includes a ₹{d.tip} tip</p>}
      {d.scheduled_for && <p className="booked">Deliver at {formatSlot(d.scheduled_for)}</p>}
      {d.instructions.length > 0 && <p className="note"><strong>{instructionsText(d.instructions)}</strong></p>}
      {d.directions && <p className="note">How to find it: {d.directions}</p>}
      {d.note && <p className="note">Note: {d.note}</p>}
      <div className="row actions">
        <a className="button secondary call" href={googleMaps(stop)} target="_blank" rel="noreferrer"><Navigation size={17} aria-hidden /> Open in Google Maps</a>
        <CallLink who={receiver.name} phone={receiver.phone} />
      </div>
      <Chat key={`chat ${d.id}`} orderId={d.id} name={d.customer_name} unread={d.unread} />
      {d.tracking && <Guide key={d.id} delivery={d} />}
      {['confirmed', 'preparing'].includes(d.status) && <p role="status">The kitchen is still working on this order. {d.ready_by ? `The food should be ready around ${clock(d.ready_by)}.` : 'You can pick it up once it is ready.'}</p>}
      {!pickedUp && (d.agent_arrived_at
        ? <p className="arrived-note">You told the kitchen you are here at {clock(d.agent_arrived_at)}.</p>
        : <button className="button secondary" disabled={busy} onClick={() => act(`/agent/orders/${d.id}/arrived`)}>I'm at the restaurant</button>)}
      {d.status === 'ready' && <button className="button" disabled={busy} onClick={() => act(`/agent/orders/${d.id}/pickup`)}>I have picked it up</button>}
      {pickedUp && <p className="collect">{paymentText(d)}</p>}
      {pickedUp && leaveAtDoor(d) && <DoorPhoto delivery={d} busy={busy} act={act} />}
      {pickedUp && !leaveAtDoor(d) && (d.code_locked
        ? <p>An admin needs to complete this delivery because the code was entered wrongly too many times.</p>
        : (
          <form className="code-form" onSubmit={deliver}>
            <label className="field">
              <span>Delivery code</span>
              <input name="code" required inputMode="numeric" autoComplete="off" pattern="[0-9]{4}" maxLength={4} title="4-digit code" />
              <small>Ask {receiver.name.split(' ')[0]} for the 4-digit code after you hand over the food.</small>
            </label>
            <button className="button" disabled={busy}>Complete delivery</button>
          </form>
        ))}
      {pickedUp && (d.can_return_at
        ? (
          <div className="waiting" role="status">
            <p>Waiting for {receiver.name.split(' ')[0]}. Keep calling. {now < new Date(d.can_return_at) ? `If nobody answers, you can take the food back at ${clock(d.can_return_at)}.` : 'You can now take the food back.'}</p>
            <button className="button secondary" disabled={busy || now < new Date(d.can_return_at)} onClick={() => confirm('Take the food back? The order will be marked as not delivered.') && act(`/agent/orders/${d.id}/undelivered`)}>Could not deliver</button>
          </div>
        )
        : <p><button className="link" disabled={busy} onClick={() => act(`/agent/orders/${d.id}/not-answering`)}>Customer not answering</button></p>)}
      {pickedUp && (d.pin_reported_at
        ? <p className="arrived-note">You told {receiver.name.split(' ')[0]} the map pin is wrong.</p>
        : <p><button className="link" disabled={busy} onClick={() => confirm(`Tell ${d.customer_name.split(' ')[0]} the map pin is in the wrong place?`) && act(`/agent/orders/${d.id}/wrong-pin`)}>Map pin is wrong</button></p>)}
      {pickedUp && <PickupRating d={d} busy={busy} act={act} />}
      {pickedUp && d.payment_method === 'cod' && d.payment_status !== 'paid' && (
        <p><button className="link danger" disabled={busy}
          onClick={() => confirm(`Did ${receiver.name.split(' ')[0]} refuse to take or pay for the order? It will be cancelled.`) && act(`/agent/orders/${d.id}/refused`)}>Customer refused the order</button></p>
      )}
      <dl className="details">
        <dt>Order</dt><dd>#{d.id}</dd>
        <dt>Items</dt><dd>{d.items.filter((i) => i.ran_out !== 'removed').map((i) => `${i.quantity} × ${i.name}`).join(', ')}</dd>
        <dt>Pick up from</dt><dd>{d.restaurant_name}, {d.restaurant_area}</dd>
        <dt>Deliver to</dt><dd>{receiver.name}{d.recipient_name && `, ordered by ${d.customer_name}`}<br />{d.address}, {d.area}</dd>
        <dt>Payment</dt><dd>{paymentText(d)}</dd>
      </dl>
    </section>
  );
}
