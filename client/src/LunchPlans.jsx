import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from './api.js';
import { Checkbox, formatHour } from './Bits.jsx';
import { useAction, useLoad } from './hooks.js';
import { usePlace } from './place.jsx';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const dayText = (date) => new Date(`${date}T12:00:00+05:30`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' });

/** Daily lunch: a dish that Tomato orders on chosen weekdays, paid from the wallet. */
export default function LunchPlans() {
  const { data, error: loadError, reload } = useLoad('/lunch-plans');
  const { busy, error, run } = useAction();
  const [adding, setAdding] = useState(false);
  const change = (id, body) => run(async () => { await api(`/lunch-plans/${id}`, { method: 'PATCH', body }); await reload(); });
  const remove = (id) => run(async () => { await api(`/lunch-plans/${id}`, { method: 'DELETE' }); await reload(); });
  const plans = data?.plans ?? [];

  return (
    <section className="edit-form lunch-plans" id="lunch">
      <h2>Daily lunch</h2>
      <p>Choose a dish and the days you want it. Two hours before lunch, Tomato orders it for you and pays from your <Link to="/wallet">wallet</Link>. If the wallet is short or the dish is not available, we tell you.</p>
      {loadError && <p className="error" role="alert">{loadError}</p>}
      {plans.length > 0 && (
        <ul className="plain">
          {plans.map((p) => (
            <li key={p.id} className="lunch-plan">
              <p><strong>{p.quantity > 1 && `${p.quantity} × `}{p.dish_name}</strong> from {p.restaurant_name}</p>
              <p>{p.weekdays.length === 7 ? 'Every day' : p.weekdays.map((d) => DAYS[d - 1]).join(', ')} at {formatHour(p.time)}, to {p.address_label}</p>
              <p role="status">
                {p.paused ? 'Paused.' : p.next_on ? `Next: ${dayText(p.next_on)}.` : 'No lunch in the coming week.'}
                {p.skip_on && ` Skipping ${dayText(p.skip_on)}.`}
              </p>
              {p.last_order_id && <p><Link to={`/orders/${p.last_order_id}`}>Latest lunch order #{p.last_order_id}</Link></p>}
              {p.last_error && <p className="error">On {dayText(p.last_run_on)}, it could not be ordered: {p.last_error}</p>}
              <div className="row">
                <button type="button" className="button secondary" disabled={busy} onClick={() => change(p.id, { paused: !p.paused })}>{p.paused ? 'Resume' : 'Pause'}</button>
                {p.skip_on
                  ? <button type="button" className="button secondary" disabled={busy} onClick={() => change(p.id, { skip: null })}>Don't skip</button>
                  : !p.paused && p.next_on && <button type="button" className="button secondary" disabled={busy} onClick={() => change(p.id, { skip: p.next_on })}>Skip {DAYS[(new Date(`${p.next_on}T12:00:00+05:30`).getDay() + 6) % 7]}</button>}
                <button type="button" className="link danger" disabled={busy} onClick={() => remove(p.id)}>Delete</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {adding
        ? <NewPlan times={data?.times ?? []} onDone={() => { setAdding(false); reload(); }} onCancel={() => setAdding(false)} />
        : plans.length < 3 && <div className="row"><button type="button" className="button secondary" onClick={() => setAdding(true)}>New lunch plan</button></div>}
    </section>
  );
}

function NewPlan({ times, onDone, onCancel }) {
  const { city } = usePlace();
  const { data: restaurants } = useLoad('/restaurants');
  const { data: addresses } = useLoad('/addresses');
  const [restaurantId, setRestaurantId] = useState('');
  const [days, setDays] = useState([1, 2, 3, 4, 5]);
  const { busy, error, run } = useAction();
  const here = (restaurants ?? []).filter((r) => r.city === city);

  const save = (e) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    run(async () => {
      await api('/lunch-plans', {
        method: 'POST',
        body: { restaurantId: Number(restaurantId), itemId: Number(form.get('item')), quantity: Number(form.get('quantity')), addressId: Number(form.get('address')), weekdays: days, time: form.get('time') },
      });
      onDone();
    });
  };
  const toggle = (d) => setDays((list) => (list.includes(d) ? list.filter((x) => x !== d) : [...list, d].sort()));

  if (addresses && !addresses.length) return <p>Save a delivery address above first.</p>;
  return (
    <form className="lunch-form" onSubmit={save}>
      <label className="field"><span>Restaurant</span>
        <select required value={restaurantId} onChange={(e) => setRestaurantId(e.target.value)}>
          <option value="">Choose a restaurant</option>
          {here.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      </label>
      {restaurantId ? <DishSelect key={restaurantId} restaurantId={restaurantId} /> : <DishSelect.Empty />}
      <label className="field"><span>How many</span>
        <select name="quantity" defaultValue="1">{[1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}</select>
      </label>
      <fieldset className="checks">
        <legend>Days</legend>
        {DAYS.map((name, i) => <Checkbox key={name} label={name} checked={days.includes(i + 1)} onChange={() => toggle(i + 1)} />)}
      </fieldset>
      <label className="field"><span>Lunch at</span>
        <select name="time" defaultValue="13:00">{times.map((time) => <option key={time} value={time}>{formatHour(time)}</option>)}</select>
      </label>
      <label className="field"><span>Deliver to</span>
        <select name="address" required>{(addresses ?? []).map((a) => <option key={a.id} value={a.id}>{a.label}, {a.line}</option>)}</select>
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row">
        <button className="button" disabled={busy || !days.length}>Save lunch plan</button>
        <button type="button" className="link" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function DishSelect({ restaurantId }) {
  const { data } = useLoad(`/restaurants/${restaurantId}`);
  const dishes = (data?.menu ?? []).filter((d) => d.is_available);
  return (
    <label className="field"><span>Dish</span>
      <select name="item" required disabled={!dishes.length}>
        {dishes.map((d) => <option key={d.id} value={d.id}>{d.name}, ₹{d.price}</option>)}
      </select>
    </label>
  );
}
DishSelect.Empty = () => <label className="field"><span>Dish</span><select name="item" required disabled><option value="">Choose a restaurant first</option></select></label>;
