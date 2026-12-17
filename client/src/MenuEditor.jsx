import { useState } from 'react';
import { api } from './api.js';
import { Field } from './AuthForm.jsx';
import { Checkbox, VegMark } from './Bits.jsx';
import { useAction } from './hooks.js';
import PhotoInput from './PhotoInput.jsx';

function DishForm({ item, pureVeg, categories, uploadTo, onSave, onClose }) {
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
      <PhotoInput uploadTo={uploadTo} initial={item?.image} onBusy={setUploading} />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row">
        <button className="button" disabled={busy || uploading}>{item ? 'Save dish' : 'Add dish'}</button>
        <button type="button" className="link" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

/** A restaurant's menu with its editing tools. `base` is the API the user may use: '/admin' or '/kitchen'. */
export default function MenuEditor({ restaurant: r, base, addTo, reload }) {
  // What is being edited: 'new' for a new dish, or a dish ID.
  const [editing, setEditing] = useState(null);
  const action = useAction();

  const send = async (path, method, body) => { await api(path, { method, body }); await reload(); };
  const close = () => setEditing(null);
  const save = (path, method) => async (body) => { await send(path, method, body); close(); };
  const remove = (item) => confirm(`Delete ${item.name} from the menu? Past orders keep it.`) && action.run(() => send(`${base}/items/${item.id}`, 'DELETE'));
  const setAvailable = (item) => action.run(() => send(`${base}/items/${item.id}`, 'PATCH', { is_available: !item.is_available }));
  const categories = [...new Set(r.menu.map((item) => item.category))];
  const form = { pureVeg: r.pure_veg, categories, uploadTo: `${base}/photos`, onClose: close };

  return (
    <>
      {editing === 'new'
        ? <DishForm {...form} onSave={save(addTo, 'POST')} />
        : <button className="button" onClick={() => setEditing('new')}>Add dish</button>}
      {action.error && <p className="error" role="alert">{action.error}</p>}
      {r.menu.length === 0 && editing !== 'new' && <p>No dishes yet. Customers see an empty menu until you add one.</p>}
      {categories.map((category) => (
        <section className="menu-category" key={category}>
          <h3>{category}</h3>
          <ul className="lines admin-list">
            {r.menu.filter((item) => item.category === category).map((item) => (editing === item.id
              ? <li key={item.id}><DishForm {...form} item={item} onSave={save(`${base}/items/${item.id}`, 'PUT')} /></li>
              : (
                <li key={item.id}>
                  {item.image ? <img src={item.image} alt="" width="640" height="480" loading="lazy" /> : <span className="no-photo">No photo</span>}
                  <span className="grow"><VegMark isVeg={item.is_veg} /> {item.name}, ₹{item.price}<br /><small>{[item.is_bestseller && 'Bestseller', !item.is_available && 'Sold out'].filter(Boolean).join(', ')}</small></span>
                  <span className="item-actions">
                    <button className="link" aria-label={`Edit ${item.name}`} onClick={() => setEditing(item.id)}>Edit</button>
                    <button className="link" disabled={action.busy} onClick={() => setAvailable(item)}>{item.is_available ? 'Mark sold out' : 'Mark available'}</button>
                    <button className="link danger" disabled={action.busy} aria-label={`Delete ${item.name}`} onClick={() => remove(item)}>Delete</button>
                  </span>
                </li>
              )))}
          </ul>
        </section>
      ))}
    </>
  );
}
