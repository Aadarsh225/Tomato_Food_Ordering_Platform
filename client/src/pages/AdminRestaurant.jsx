import { ArrowLeft } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { Field } from '../AuthForm.jsx';
import { VegMark } from '../Bits.jsx';
import Heading from '../Heading.jsx';
import { useAction, useLoad } from '../hooks.js';
import PhotoInput from '../PhotoInput.jsx';
import { Checkbox, RestaurantForm } from './AdminRestaurants.jsx';

function DishForm({ item, pureVeg, categories, onSave, onClose }) {
  const { busy, error, run } = useAction();
  const [uploading, setUploading] = useState(false);
  const save = (event) => {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    run(() => onSave({
      name: f.get('name'), category: f.get('category'), description: f.get('description'), price: Number(f.get('price')), image: f.get('image') || null,
      is_veg: pureVeg || f.get('diet') === 'veg', is_bestseller: f.has('is_bestseller'), is_available: f.has('is_available'),
    }));
  };
  return (
    <form className="edit-form" onSubmit={save}>
      <Field label="Dish name" name="name" defaultValue={item?.name} minLength={2} maxLength={80} autoFocus />
      <div className="pair">
        <Field label="Category" name="category" defaultValue={item?.category} minLength={2} maxLength={40} list="categories" hint="Such as Starters or Drinks" />
        <Field label="Price (₹)" name="price" type="number" min={1} max={100000} defaultValue={item?.price} />
      </div>
      <datalist id="categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
      <Field label="Description (optional)" name="description" defaultValue={item?.description} required={false} maxLength={200} />
      {!pureVeg && (
        <label className="field">
          <span>Type</span>
          <select name="diet" required defaultValue={item ? (item.is_veg ? 'veg' : 'nonveg') : ''}>
            <option value="" disabled>Choose one</option><option value="veg">Veg</option><option value="nonveg">Non-veg</option>
          </select>
        </label>
      )}
      <Checkbox label="Bestseller" name="is_bestseller" defaultChecked={item?.is_bestseller} />
      <Checkbox label="Available to order" name="is_available" defaultChecked={item?.is_available ?? true} />
      <PhotoInput initial={item?.image} onBusy={setUploading} />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row">
        <button className="button" disabled={busy || uploading}>{item ? 'Save dish' : 'Add dish'}</button>
        <button type="button" className="link" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

export default function AdminRestaurant() {
  const { id } = useParams();
  const { data: r, error, reload } = useLoad(`/restaurants/${encodeURIComponent(id)}`);
  // What is being edited: 'details', 'new' for a new dish, or a dish ID.
  const [editing, setEditing] = useState(null);
  const action = useAction();
  const navigate = useNavigate();

  const back = <Link className="back" to="/admin/restaurants"><ArrowLeft size={17} aria-hidden /> All restaurants</Link>;
  if (!r) return <>{back}{error ? <p className="error" role="alert">{error}</p> : <p role="status">Loading restaurant…</p>}</>;

  const send = async (path, method, body) => { await api(path, { method, body }); await reload(); };
  const save = (path, method) => async (body) => { await send(path, method, body); setEditing(null); };
  const close = () => setEditing(null);
  const categories = [...new Set(r.menu.map((item) => item.category))];

  const removeRestaurant = () => confirm(`Delete ${r.name} and its whole menu? This cannot be undone.`) && action.run(async () => {
    await api(`/admin/restaurants/${r.id}`, { method: 'DELETE' });
    navigate('/admin/restaurants', { replace: true });
  });
  const removeDish = (item) => confirm(`Delete ${item.name} from the menu? Past orders keep it.`) && action.run(() => send(`/admin/items/${item.id}`, 'DELETE'));
  const setAvailable = (item) => action.run(() => send(`/admin/items/${item.id}`, 'PATCH', { is_available: !item.is_available }));

  return (
    <>
      {back}
      <Heading>{r.name}</Heading>
      {(action.error || error) && <p className="error" role="alert">{action.error || error}</p>}
      {editing === 'details' ? <RestaurantForm restaurant={r} submit="Save changes" onSave={save(`/admin/restaurants/${r.id}`, 'PUT')} onClose={close} /> : (
        <section>
          <p>{r.cuisines}, {r.area}. {r.eta_minutes} min, ₹{r.cost_for_two} for two. {r.pure_veg && 'Pure veg. '}<span className={r.is_open ? 'status active' : 'status blocked'}>{r.is_open ? 'Open' : 'Closed'}</span></p>
          <div className="row actions">
            <button className="button secondary" onClick={() => setEditing('details')}>Edit details</button>
            <button className="link danger" disabled={action.busy} onClick={removeRestaurant}>Delete restaurant</button>
          </div>
        </section>
      )}
      <div className="title-row menu-title"><h2>Menu</h2>{editing !== 'new' && <button className="button" onClick={() => setEditing('new')}>Add dish</button>}</div>
      {editing === 'new' && <DishForm pureVeg={r.pure_veg} categories={categories} onSave={save(`/admin/restaurants/${r.id}/items`, 'POST')} onClose={close} />}
      {r.menu.length === 0 && editing !== 'new' && <p>No dishes yet. Customers see an empty menu until you add one.</p>}
      {categories.map((category) => (
        <section key={category}>
          <h3>{category}</h3>
          <ul className="lines admin-list">
            {r.menu.filter((item) => item.category === category).map((item) => (editing === item.id
              ? <li key={item.id}><DishForm item={item} pureVeg={r.pure_veg} categories={categories} onSave={save(`/admin/items/${item.id}`, 'PUT')} onClose={close} /></li>
              : (
                <li key={item.id}>
                  {item.image ? <img src={item.image} alt="" width="640" height="480" loading="lazy" /> : <span className="no-photo">No photo</span>}
                  <span className="grow"><VegMark isVeg={item.is_veg} /> {item.name}, ₹{item.price}<br /><small>{[item.is_bestseller && 'Bestseller', !item.is_available && 'Sold out'].filter(Boolean).join(', ')}</small></span>
                  <span className="item-actions">
                    <button className="link" aria-label={`Edit ${item.name}`} onClick={() => setEditing(item.id)}>Edit</button>
                    <button className="link" disabled={action.busy} onClick={() => setAvailable(item)}>{item.is_available ? 'Mark sold out' : 'Mark available'}</button>
                    <button className="link danger" disabled={action.busy} aria-label={`Delete ${item.name}`} onClick={() => removeDish(item)}>Delete</button>
                  </span>
                </li>
              )))}
          </ul>
        </section>
      ))}
    </>
  );
}
