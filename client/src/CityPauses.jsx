import { CloudRain } from 'lucide-react';
import { api } from './api.js';
import { Field } from './AuthForm.jsx';
import { CITIES } from './geo.js';
import { useAction, useLoad } from './hooks.js';

const cityName = (slug) => CITIES.find((c) => c.slug === slug)?.name ?? slug;
const clock = (at) => new Date(at).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });

/** For customers: shown while deliveries in their city are paused. */
export function PauseNotice({ city }) {
  const { data } = useLoad('/city-pauses');
  const pause = data?.find((p) => p.city === city);
  if (!pause) return null;
  return (
    <p className="pause-notice" role="status">
      <CloudRain size={20} aria-hidden="true" />
      <span><strong>Deliveries in {cityName(city)} are paused until {clock(pause.until)}</strong><br />{pause.reason}. You can still pick up your order, or book a delivery for later.</span>
    </p>
  );
}

/** For admins: stop deliveries in a whole city for a few hours, such as for heavy rain. */
export function AdminCityPauses() {
  const { data: pauses, error, reload } = useLoad('/city-pauses');
  const { busy, error: actionError, run } = useAction();
  const pause = (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const { city, reason, hours } = Object.fromEntries(new FormData(form));
    if (!window.confirm(`Stop deliveries in ${cityName(city)} for ${hours} ${hours === '1' ? 'hour' : 'hours'}?`)) return;
    run(async () => { await api(`/admin/city-pauses/${city}`, { method: 'PUT', body: { reason, hours: Number(hours) } }); form.reset(); await reload(); });
  };
  const resume = (city) => run(async () => { await api(`/admin/city-pauses/${city}`, { method: 'DELETE' }); await reload(); });
  return (
    <section className="city-pauses">
      <h2>Pause deliveries</h2>
      {pauses?.map((p) => (
        <div key={p.city} className="row pause-row">
          <p><strong>{cityName(p.city)}</strong>: paused until {clock(p.until)}, {p.reason}</p>
          <button className="button secondary" disabled={busy} onClick={() => resume(p.city)}>Resume {cityName(p.city)}</button>
        </div>
      ))}
      <details>
        <summary>Pause a city</summary>
        <form className="edit-form" onSubmit={pause}>
          <p>New delivery orders in the city are refused until the pause ends. Orders already placed carry on, and pickup and deliveries booked for later still work.</p>
          <div className="pair">
            <label className="field"><span>City</span><select name="city">{CITIES.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}</select></label>
            <label className="field"><span>For</span><select name="hours" defaultValue="2">{[1, 2, 3, 6].map((h) => <option key={h} value={h}>{h} {h === 1 ? 'hour' : 'hours'}</option>)}</select></label>
          </div>
          <Field label="Reason customers see" name="reason" maxLength={100} placeholder="Heavy rain" />
          <div className="row"><button className="button" disabled={busy}>Pause deliveries</button></div>
        </form>
      </details>
      {(error || actionError) && <p className="error" role="alert">{error || actionError}</p>}
    </section>
  );
}
