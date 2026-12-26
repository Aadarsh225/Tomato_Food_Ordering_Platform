import { ArrowLeft } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { HYGIENE_LABELS, closedText, formatTime, hoursText } from '../Bits.jsx';
import Heading from '../Heading.jsx';
import { useAction, useLoad } from '../hooks.js';
import MenuEditor from '../MenuEditor.jsx';
import { Review } from '../Ratings.jsx';
import RestaurantLogin from '../RestaurantLogin.jsx';
import { RestaurantForm } from './AdminRestaurants.jsx';

/** Lets an admin take down a review that should not be public. */
/** Each change to a dish's price, newest first. */
function PriceChanges({ restaurant }) {
  const { data: changes, error } = useLoad(`/admin/restaurants/${restaurant.id}/price-changes`);
  if (error) return <p className="error" role="alert">{error}</p>;
  if (!changes?.length) return null;
  return (
    <section>
      <h2>Price changes</h2>
      <ul className="lines price-changes">
        {changes.map((c) => (
          <li key={c.id}><span className="grow">{c.name}: ₹{c.old_price} to ₹{c.new_price} <small className={c.new_price > c.old_price ? 'up' : 'down'}>{c.new_price > c.old_price ? `+₹${c.new_price - c.old_price}` : `−₹${c.old_price - c.new_price}`}</small></span><small>{formatTime(c.changed_at)}</small></li>
        ))}
      </ul>
    </section>
  );
}

function Reviews({ restaurant }) {
  const { data: reviews, error, reload } = useLoad(`/admin/restaurants/${restaurant.id}/reviews`);
  const action = useAction();
  const setHidden = (v) => action.run(async () => {
    await api(`/admin/reviews/${v.id}`, { method: 'PATCH', body: { is_hidden: !v.is_hidden } });
    await reload();
  });
  return (
    <section className="menu">
      <div className="title-row menu-title"><h2>Reviews</h2></div>
      {(action.error || error) && <p className="error" role="alert">{action.error || error}</p>}
      {reviews?.length === 0 && <p>No written reviews yet.</p>}
      <ul>
        {reviews?.map((v) => (
          <Review key={v.id} review={v} from={restaurant.name}>
            <div className="row actions">
              {v.is_hidden && <span className="status blocked">Hidden from customers</span>}
              <button className="link" disabled={action.busy} aria-label={`${v.is_hidden ? 'Show' : 'Hide'} review by ${v.customer}, order ${v.id}`} onClick={() => setHidden(v)}>{v.is_hidden ? 'Show' : 'Hide'}</button>
            </div>
          </Review>
        ))}
      </ul>
    </section>
  );
}

export default function AdminRestaurant() {
  const { id } = useParams();
  const { data: r, error, reload } = useLoad(`/restaurants/${encodeURIComponent(id)}`);
  const [editing, setEditing] = useState(false);
  const action = useAction();
  const navigate = useNavigate();

  const back = <Link className="back" to="/admin/restaurants"><ArrowLeft size={17} aria-hidden /> All restaurants</Link>;
  if (!r) return <>{back}{error ? <p className="error" role="alert">{error}</p> : <p role="status">Loading restaurant…</p>}</>;

  const save = async (body) => {
    await api(`/admin/restaurants/${r.id}`, { method: 'PUT', body });
    await reload();
    setEditing(false);
  };
  const removeRestaurant = () => confirm(`Delete ${r.name} and its whole menu? This cannot be undone.`) && action.run(async () => {
    await api(`/admin/restaurants/${r.id}`, { method: 'DELETE' });
    navigate('/admin/restaurants', { replace: true });
  });

  return (
    <>
      {back}
      <Heading>{r.name}</Heading>
      {(action.error || error) && <p className="error" role="alert">{action.error || error}</p>}
      {editing ? <RestaurantForm restaurant={r} submit="Save changes" onSave={save} onClose={() => setEditing(false)} /> : (
        <section>
          <p>{r.cuisines}, {r.area}. {r.eta_minutes} min for 3 km{r.learned_from ? ` (kitchen time ${r.kitchen_minutes} min, learned from ${r.learned_from} orders; set to ${r.set_eta})` : ''}, ₹{r.cost_for_two} for two. {hoursText(r)}. {r.packaging_fee > 0 && `Packaging ₹${r.packaging_fee}. `}Delivers up to {r.delivery_km} km. {r.hygiene_rating && `Hygiene ${HYGIENE_LABELS[r.hygiene_rating].toLowerCase()}. `}{r.fssai_licence && `FSSAI ${r.fssai_licence}. `}{r.pure_veg && 'Pure veg. '}<span className={r.is_open ? 'status active' : 'status blocked'}>{r.is_open ? 'Open' : closedText(r)}</span></p>
          <div className="row actions">
            <button className="button secondary" onClick={() => setEditing(true)}>Edit details</button>
            <button className="link danger" disabled={action.busy} onClick={removeRestaurant}>Delete restaurant</button>
          </div>
        </section>
      )}
      <RestaurantLogin restaurant={r} />
      <div className="title-row menu-title"><h2>Menu</h2></div>
      <MenuEditor restaurant={r} base="/admin" addTo={`/admin/restaurants/${r.id}/items`} importTo={`/admin/restaurants/${r.id}/menu/import`} reload={reload} />
      <PriceChanges key={r.menu.map((m) => m.price).join()} restaurant={r} />
      <Reviews restaurant={r} />
    </>
  );
}
