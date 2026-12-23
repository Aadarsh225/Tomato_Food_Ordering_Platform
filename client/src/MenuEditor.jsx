import { useState } from 'react';
import { api } from './api.js';
import { Field } from './AuthForm.jsx';
import { Checkbox, TAG_LABELS, VegMark, servedText } from './Bits.jsx';
import { useAction } from './hooks.js';
import PhotoInput from './PhotoInput.jsx';

/** Rows of names and prices, for sizes or add-ons. The form reads them by field name. */
function OptionRows({ what, rows, setRows, minPrice, max, hint }) {
  const add = (count) => setRows([...rows, ...Array.from({ length: count }, () => ({ key: crypto.getRandomValues(new Uint32Array(1))[0] }))]);
  return (
    <fieldset className="option-rows">
      <legend>{what === 'size' ? 'Sizes' : 'Add-ons'} (optional)</legend>
      {rows.map((row, i) => (
        <div className="row" key={row.key}>
          <input name={`${what}_name`} aria-label={`Name of ${what} ${i + 1}`} placeholder="Name" required maxLength={40} defaultValue={row.name} />
          <input name={`${what}_price`} aria-label={`Price of ${what} ${i + 1} in rupees`} placeholder="₹" type="number" required min={minPrice} max={100000} defaultValue={row.price} />
          <button type="button" className="link danger" aria-label={`Remove ${what} ${i + 1}`} onClick={() => setRows(rows.filter((r) => r !== row))}>Remove</button>
        </div>
      ))}
      <small>{hint}</small>
      {rows.length < max && <button type="button" className="link" onClick={() => add(what === 'size' && !rows.length ? 2 : 1)}>{what === 'size' && !rows.length ? 'Add sizes' : `Add ${what === 'size' ? 'a size' : 'an add-on'}`}</button>}
    </fieldset>
  );
}

function DishForm({ item, pureVeg, categories, uploadTo, onSave, onClose }) {
  const { busy, error, run } = useAction();
  const [uploading, setUploading] = useState(false);
  const [sizes, setSizes] = useState(() => (item?.sizes ?? []).map((s, key) => ({ ...s, key })));
  const [addons, setAddons] = useState(() => (item?.addons ?? []).map((a, key) => ({ ...a, key })));
  const save = (event) => {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    const options = (what) => f.getAll(`${what}_name`).map((name, i) => ({ name, price: Number(f.getAll(`${what}_price`)[i]) }));
    run(() => onSave({
      name: f.get('name'), category: f.get('category'), description: f.get('description'), price: Number(f.get('price')), image: f.get('image') || null,
      is_veg: pureVeg || f.get('diet') === 'veg', is_bestseller: f.has('is_bestseller'), is_available: f.has('is_available'),
      sizes: options('size'), addons: options('addon'), tags: f.getAll('tags'), calories: f.get('calories') ? Number(f.get('calories')) : null,
      served_from: f.get('served_from'), served_until: f.get('served_until'), daily_stock: f.get('daily_stock') ? Number(f.get('daily_stock')) : null,
    }));
  };
  return (
    <form className="edit-form" onSubmit={save}>
      <Field label="Dish name" name="name" defaultValue={item?.name} minLength={2} maxLength={80} autoFocus />
      <div className="pair">
        <Field label="Category" name="category" defaultValue={item?.category} minLength={2} maxLength={40} list="categories" hint="Such as Starters or Drinks" />
        {sizes.length === 0 && <Field label="Price (₹)" name="price" type="number" min={1} max={100000} defaultValue={item?.price} />}
      </div>
      <datalist id="categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
      <OptionRows what="size" rows={sizes} setRows={setSizes} minPrice={1} max={5} hint="Such as Half and Full. Enter the full price of each." />
      <OptionRows what="addon" rows={addons} setRows={setAddons} minPrice={0} max={10} hint="Such as Extra cheese. Enter what it adds to the price." />
      <Field label="Description (optional)" name="description" defaultValue={item?.description} required={false} maxLength={200} />
      {!pureVeg && (
        <label className="field">
          <span>Type</span>
          <select name="diet" required defaultValue={item ? (item.is_veg ? 'veg' : 'nonveg') : ''}>
            <option value="" disabled>Choose one</option><option value="veg">Veg</option><option value="nonveg">Non-veg</option>
          </select>
        </label>
      )}
      <fieldset className="dish-tags">
        <legend>Tags (optional)</legend>
        {Object.entries(TAG_LABELS).map(([tag, label]) => (
          <label key={tag}><input type="checkbox" name="tags" value={tag} defaultChecked={item?.tags?.includes(tag)} /> {label}</label>
        ))}
      </fieldset>
      <Field label="Calories (optional)" name="calories" type="number" min={10} max={3000} required={false} defaultValue={item?.calories ?? ''} hint="For one plate, in kcal" />
      <div className="pair">
        <Field label="Served from" name="served_from" type="time" defaultValue={item?.served_from ?? '00:00'} hint="Such as 07:00 for breakfast" />
        <Field label="Served until" name="served_until" type="time" defaultValue={item?.served_until ?? '00:00'} hint="The same time as above means all day" />
      </div>
      <Field label="Daily stock (optional)" name="daily_stock" type="number" min={1} max={10000} required={false} defaultValue={item?.daily_stock ?? ''} hint="How many you can make each day. The dish sells out by itself when they are gone, and starts again tomorrow." />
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
/** canEdit false leaves only the sold-out switches, for kitchen staff. */
export default function MenuEditor({ restaurant: r, base, addTo, reload, canEdit = true }) {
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
        : canEdit && <button className="button" onClick={() => setEditing('new')}>Add dish</button>}
      {action.error && <p className="error" role="alert">{action.error}</p>}
      {r.menu.length === 0 && editing !== 'new' && <p>{canEdit ? 'No dishes yet. Customers see an empty menu until you add one.' : 'No dishes yet.'}</p>}
      {categories.map((category) => (
        <section className="menu-category" key={category}>
          <h3>{category}</h3>
          <ul className="lines admin-list">
            {r.menu.filter((item) => item.category === category).map((item) => (editing === item.id
              ? <li key={item.id}><DishForm {...form} item={item} onSave={save(`${base}/items/${item.id}`, 'PUT')} /></li>
              : (
                <li key={item.id}>
                  {item.image ? <img src={item.image} alt="" width="640" height="480" loading="lazy" /> : <span className="no-photo">No photo</span>}
                  <span className="grow"><VegMark isVeg={item.is_veg} /> {item.name}, {item.sizes.length > 0 && 'from '}₹{item.price}<br /><small>{[item.sizes.map((s) => s.name).join(' / '), item.addons.length > 0 && `${item.addons.length} add-on${item.addons.length > 1 ? 's' : ''}`, item.is_bestseller && 'Bestseller', ...(item.tags ?? []).map((t) => TAG_LABELS[t]), item.calories && `${item.calories} kcal`, item.served_from !== item.served_until && servedText(item), item.daily_stock && `${Math.max(item.stock_left, 0)} of ${item.daily_stock} left today`, !item.is_available && 'Sold out'].filter(Boolean).join(', ')}</small></span>
                  <span className="item-actions">
                    {canEdit && <button className="link" aria-label={`Edit ${item.name}`} onClick={() => setEditing(item.id)}>Edit</button>}
                    <button className="link" disabled={action.busy} onClick={() => setAvailable(item)}>{item.is_available ? 'Mark sold out' : 'Mark available'}</button>
                    {canEdit && <button className="link danger" disabled={action.busy} aria-label={`Delete ${item.name}`} onClick={() => remove(item)}>Delete</button>}
                  </span>
                </li>
              )))}
          </ul>
        </section>
      ))}
    </>
  );
}
