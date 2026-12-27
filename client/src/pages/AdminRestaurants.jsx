import { TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { Field } from '../AuthForm.jsx';
import { Checkbox, HYGIENE_LABELS, closedText } from '../Bits.jsx';
import Heading from '../Heading.jsx';
import { CITIES, cityName, hasPin } from '../geo.js';
import { useAction, useLoad } from '../hooks.js';
import ReviewReports from '../ReviewReports.jsx';
import PhotoInput from '../PhotoInput.jsx';
import PinPicker from '../PinPicker.jsx';

/** Also the partner sign-up form, which uploads without an admin login, starts closed, and adds the owner's fields as children. */
export function RestaurantForm({ restaurant: r, submit, onSave, onClose, uploadTo = '/admin/photos', partner = false, children }) {
  const { busy, error, run } = useAction();
  const [uploading, setUploading] = useState(false);
  const [pin, setPin] = useState(() => (hasPin(r) ? { lat: r.lat, lng: r.lng } : null));
  const save = (event) => {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    run(async () => {
      if (!pin) throw new Error('Move the map to put the pin on the restaurant.');
      await onSave({
        ...pin,
        name: f.get('name'), cuisines: f.get('cuisines'), area: f.get('area'), image: f.get('image'),
        eta_minutes: Number(f.get('eta_minutes')), cost_for_two: Number(f.get('cost_for_two')),
        pure_veg: f.has('pure_veg'), is_open: f.has('is_open'),
        opens_at: f.get('opens_at'), closes_at: f.get('closes_at'), packaging_fee: Number(f.get('packaging_fee')), ...(!partner && { delivery_km: Number(f.get('delivery_km')), fssai_licence: f.get('fssai_licence'), hygiene_rating: f.get('hygiene_rating'), hygiene_checked_on: f.get('hygiene_checked_on') }),
      }, f);
    });
  };
  return (
    <form className="edit-form" onSubmit={save}>
      <Field label="Name" name="name" defaultValue={r?.name} minLength={2} maxLength={80} />
      <Field label="Cuisines" name="cuisines" defaultValue={r?.cuisines} minLength={2} maxLength={120} hint="Separate with commas, such as Pizza, Italian" />
      <Field label="Area" name="area" defaultValue={r?.area} minLength={2} maxLength={80} />
      <PinPicker label="Where is the restaurant?" value={pin} onChange={setPin} />
      <div className="pair">
        <Field label="Delivery time (minutes)" name="eta_minutes" type="number" min={5} max={180} defaultValue={r?.set_eta ?? 30} hint="For a typical 3 km ride. Once 5 orders are delivered, the kitchen time is learned from them, and each customer sees it plus the ride to their address" />
        <Field label="Cost for two (₹)" name="cost_for_two" type="number" min={1} max={100000} defaultValue={r?.cost_for_two} />
      </div>
      <div className="pair">
        <Field label="Opens at" name="opens_at" type="time" defaultValue={r?.opens_at ?? '00:00'} />
        <Field label="Closes at" name="closes_at" type="time" defaultValue={r?.closes_at ?? '00:00'} hint="The same time means open all day" />
      </div>
      <Field label="Packaging charge (₹)" name="packaging_fee" type="number" min={0} max={100} defaultValue={r?.packaging_fee ?? 0} hint="Added to each order. 0 for none" />
      {!partner && <Field label="Delivery range (km)" name="delivery_km" type="number" min={1} max={30} defaultValue={r?.delivery_km ?? 12} hint="Straight-line distance from the restaurant" />}
      {!partner && (
        <>
          <Field label="FSSAI food licence" name="fssai_licence" required={false} inputMode="numeric" pattern="[0-9]{14}" maxLength={14} defaultValue={r?.fssai_licence ?? ''} hint="14 digits. Leave empty if not known" />
          <div className="pair">
            <label className="field"><span>Hygiene rating</span>
              <select name="hygiene_rating" defaultValue={r?.hygiene_rating ?? ''}>
                <option value="">Not rated</option>
                {Object.entries(HYGIENE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <Field label="Inspected on" name="hygiene_checked_on" type="date" required={false} max={new Date().toISOString().slice(0, 10)} defaultValue={r?.hygiene_checked_on ?? ''} hint="Needed with a rating" />
          </div>
        </>
      )}
      <Checkbox label="Pure veg" name="pure_veg" defaultChecked={r?.pure_veg} />
      {!partner && <Checkbox label="Open for orders" name="is_open" defaultChecked={r?.taking_orders ?? true} />}
      <PhotoInput uploadTo={uploadTo} initial={r?.image} required onBusy={setUploading} />
      {children}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row">
        <button className="button" disabled={busy || uploading}>{submit}</button>
        <button type="button" className="link" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

/** A warning about how a restaurant has been doing, which an admin can dismiss with a note on what they did about it. */
function Warning({ warning: w, onDismiss }) {
  const [open, setOpen] = useState(false);
  const { busy, error, run } = useAction();
  const dismiss = (event) => {
    event.preventDefault();
    const note = new FormData(event.currentTarget).get('note');
    run(async () => {
      await api(`/admin/restaurant-warnings/${w.restaurant_id}/dismiss`, { method: 'POST', body: { kind: w.kind, note } });
      await onDismiss();
    });
  };
  return (
    <li className="restaurant-warning">
      <TriangleAlert size={16} aria-hidden /> <span className="grow">{w.text}</span>
      {!open && <button className="link" onClick={() => setOpen(true)}>Dismiss</button>}
      {open && (
        <form className="edit-form" onSubmit={dismiss}>
          <Field label="What did you do about it?" name="note" minLength={3} maxLength={300} hint="Hides this warning for 30 days" autoFocus />
          {error && <p className="error" role="alert">{error}</p>}
          <div className="row">
            <button className="button" disabled={busy}>Dismiss warning</button>
            <button type="button" className="link" onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </form>
      )}
    </li>
  );
}

export default function AdminRestaurants() {
  const { data: restaurants, error, reload } = useLoad('/restaurants');
  const { data: warnings, reload: reloadWarnings } = useLoad('/admin/restaurant-warnings');
  const flagged = new Set(warnings?.map((w) => w.restaurant_id));
  const [adding, setAdding] = useState(false);
  const [city, setCity] = useState('');
  const toggle = useAction();
  const navigate = useNavigate();

  const create = async (body) => {
    const { id } = await api('/admin/restaurants', { method: 'POST', body });
    navigate(`/admin/restaurants/${id}`);
  };
  const setOpen = (r) => toggle.run(async () => {
    await api(`/admin/restaurants/${r.id}`, { method: 'PATCH', body: { is_open: !r.taking_orders } });
    await reload();
  });

  return (
    <>
      <div className="title-row"><Heading>Restaurants</Heading>{!adding && <button className="button" onClick={() => setAdding(true)}>Add restaurant</button>}</div>
      {adding && <RestaurantForm submit="Add restaurant" onSave={create} onClose={() => setAdding(false)} />}
      {(error || toggle.error) && <p className="error" role="alert">{error || toggle.error}</p>}
      {!restaurants && !error && <p role="status">Loading restaurants…</p>}
      {restaurants?.length === 0 && <p>Add your first restaurant, then build its menu.</p>}
      {flagged.size > 0 && <p className="warning-summary" role="status"><TriangleAlert size={16} aria-hidden /> {flagged.size === 1 ? '1 restaurant needs' : `${flagged.size} restaurants need`} a look, judged on their last 30 days of orders.</p>}
      <ReviewReports />
      {restaurants?.length > 0 && (
        <div className="filters"><select aria-label="City" value={city} onChange={(e) => setCity(e.target.value)}>
          <option value="">All cities</option>
          {CITIES.map((c) => <option key={c.slug} value={c.slug}>{c.name} ({restaurants.filter((r) => r.city === c.slug).length})</option>)}
        </select></div>
      )}
      <ul className="lines admin-list">
        {restaurants?.filter((r) => !city || r.city === city).sort((a, b) => flagged.has(b.id) - flagged.has(a.id)).map((r) => (
          <li key={r.id}>
            <img src={r.image} alt="" width="640" height="480" />
            <span className="grow"><Link to={`/admin/restaurants/${r.id}`}>{r.name}</Link><br /><small>{r.cuisines}, {r.area}{hasPin(r) ? `, ${cityName(r.city)}` : ', not on the map yet'}</small></span>
            <span className={r.is_open ? 'status active' : 'status blocked'}>{r.is_open ? 'Open' : closedText(r)}</span>
            <button className="button secondary" disabled={toggle.busy} aria-label={`${r.taking_orders ? 'Close' : 'Open'} ${r.name}`} onClick={() => setOpen(r)}>{r.taking_orders ? 'Close' : 'Open'}</button>
              {flagged.has(r.id) && <ul className="restaurant-warnings">{warnings.filter((w) => w.restaurant_id === r.id).map((w) => <Warning key={w.kind} warning={w} onDismiss={reloadWarnings} />)}</ul>}
          </li>
        ))}
      </ul>
    </>
  );
}
