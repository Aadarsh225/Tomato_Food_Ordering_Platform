import { useState } from 'react';
import { api } from './api.js';
import { Field } from './AuthForm.jsx';
import { Checkbox, TAG_LABELS, VegMark, clock, servedText } from './Bits.jsx';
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
      is_veg: pureVeg || f.get('diet') === 'veg', is_egg: !pureVeg && f.get('diet') === 'egg', is_bestseller: f.has('is_bestseller'), is_available: f.has('is_available'), spice_levels: f.has('spice_levels'),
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
          <select name="diet" required defaultValue={item ? (item.is_veg ? 'veg' : item.is_egg ? 'egg' : 'nonveg') : ''}>
            <option value="" disabled>Choose one</option><option value="veg">Veg</option><option value="egg">Egg</option><option value="nonveg">Non-veg</option>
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
      <Checkbox label="Customers choose how spicy" name="spice_levels" defaultChecked={item?.spice_levels} />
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
export default function MenuEditor({ restaurant: r, base, addTo, comboTo, importTo, specialTo, reload, canEdit = true }) {
  // What is being edited: 'new' for a new dish, or a dish ID.
  const [editing, setEditing] = useState(null);
  // The dish whose sold-out choices are open.
  const [soldOut, setSoldOut] = useState(null);
  const action = useAction();

  const send = async (path, method, body) => { await api(path, { method, body }); await reload(); };
  const close = () => setEditing(null);
  const save = (path, method) => async (body) => { await send(path, method, body); close(); };
  const remove = (item) => confirm(`Delete ${item.name} from the menu? Past orders keep it.`) && action.run(() => send(`${base}/items/${item.id}`, 'DELETE'));
  const setAvailable = (item, hours = null) => { setSoldOut(null); action.run(() => send(`${base}/items/${item.id}`, 'PATCH', item.is_available ? { is_available: false, hours } : { is_available: true })); };
  const setSpecial = (id) => action.run(() => send(specialTo, 'PUT', { id }));
  const categories = [...new Set(r.menu.map((item) => item.category))];
  const form = { pureVeg: r.pure_veg, categories, uploadTo: `${base}/photos`, onClose: close };

  return (
    <>
      {editing === 'new' && <DishForm {...form} onSave={save(addTo, 'POST')} />}
      {editing === 'combo' && <ComboForm menu={r.menu} onSave={save(comboTo, 'POST')} onClose={close} />}
      {editing === 'import' && <MenuImport importTo={importTo} reload={reload} onClose={close} />}
      {canEdit && !['new', 'combo', 'import'].includes(editing) && (
        <div className="row">
          <button className="button" onClick={() => setEditing('new')}>Add dish</button>
          {comboTo && <button className="button secondary" onClick={() => setEditing('combo')}>Make a combo</button>}
          {importTo && <button className="button secondary" onClick={() => setEditing('import')}>Add from a spreadsheet</button>}
        </div>
      )}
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
                  <span className="grow">{item.id === r.special_id && <><strong className="special-tag">Today's special</strong><br /></>}<VegMark isVeg={item.is_veg} isEgg={item.is_egg} /> {item.name}, {item.sizes.length > 0 && 'from '}₹{item.price}<br /><small>{[item.combo_parts, item.combo_of && `worth ₹${item.combo_worth}`, item.combo_of && !item.parts_ready && 'hidden from customers while a dish in it is sold out, not served now, or has a daily stock', item.sizes.map((s) => s.name).join(' / '), item.addons.length > 0 && `${item.addons.length} add-on${item.addons.length > 1 ? 's' : ''}`, item.is_bestseller && 'Bestseller', item.spice_levels && 'Mild / Medium / Hot', ...(item.tags ?? []).map((t) => TAG_LABELS[t]), item.calories && `${item.calories} kcal`, item.served_from !== item.served_until && servedText(item), item.daily_stock && `${Math.max(item.stock_left, 0)} of ${item.daily_stock} left today`, !item.is_available && (item.back_at ? `Sold out, back at ${clock(item.back_at)}` : 'Sold out')].filter(Boolean).join(', ')}</small></span>
                  <span className="item-actions">
                    {canEdit && !item.combo_of && <button className="link" aria-label={`Edit ${item.name}`} onClick={() => setEditing(item.id)}>Edit</button>}
                    {canEdit && specialTo && (item.id === r.special_id
                      ? <button className="link" disabled={action.busy} onClick={() => setSpecial(null)}>No special today</button>
                      : <button className="link" disabled={action.busy} aria-label={`Make ${item.name} today's special`} onClick={() => setSpecial(item.id)}>Make today's special</button>)}
                    {item.is_available
                      ? <button className="link" disabled={action.busy} aria-expanded={soldOut === item.id} onClick={() => setSoldOut(soldOut === item.id ? null : item.id)}>Mark sold out</button>
                      : <button className="link" disabled={action.busy} onClick={() => setAvailable(item)}>Mark available</button>}
                    {canEdit && <button className="link danger" disabled={action.busy} aria-label={`Delete ${item.name}`} onClick={() => remove(item)}>Delete</button>}
                  </span>
                  {soldOut === item.id && (
                    <div className="filters sold-out-for" role="group" aria-label={`How long is ${item.name} sold out?`}>
                      <button className="chip" disabled={action.busy} onClick={() => setAvailable(item)}>Until I change it</button>
                      {[1, 2, 4].map((h) => <button key={h} className="chip" disabled={action.busy} onClick={() => setAvailable(item, h)}>For {h} {h === 1 ? 'hour' : 'hours'}</button>)}
                    </div>
                  )}
                </li>
              )))}
          </ul>
        </section>
      ))}
    </>
  );
}

const SAMPLE_MENU = 'name,price,section,veg,description\r\nGarlic Bread,149,Starters,yes,"Toasted, with herb butter"\r\nChicken Lasagne,349,Mains,no,Baked with three cheeses\r\n';
const MAX_FILE_BYTES = 90_000;

/** Adds many dishes from a CSV file: a preview first, with what is wrong on each row, then the good rows at once. */
function MenuImport({ importTo, reload, onClose }) {
  const [file, setFile] = useState(null);
  const [result, setResult] = useState(null);
  const { busy, error, run } = useAction();
  const send = (csv, save) => api(importTo, { method: 'POST', body: { csv, save } });
  const choose = (event) => {
    const chosen = event.target.files[0];
    setResult(null);
    if (!chosen) return;
    run(async () => {
      if (chosen.size > MAX_FILE_BYTES) throw new Error('This file is too big. Add up to 200 dishes at a time.');
      const csv = await chosen.text();
      setResult(await send(csv, false));
      setFile(csv);
    });
  };
  const ready = result?.rows.filter((row) => !row.error).length ?? 0;
  const add = () => run(async () => {
    const { added } = await send(file, true);
    await reload();
    setResult({ ...result, added });
  });
  return (
    <section className="panel menu-import">
      <h3>Add dishes from a spreadsheet</h3>
      <p>Save your sheet as a CSV file with the columns <strong>name, price, section, veg</strong> and, if you like, <strong>description</strong>. Write veg as yes, no or egg, and the price in whole rupees. Add photos, sizes and add-ons afterwards by editing each dish.</p>
      <p><a href={`data:text/csv;charset=utf-8,${encodeURIComponent(SAMPLE_MENU)}`} download="tomato-menu-sample.csv">Download a sample file</a></p>
      <label className="field"><span>CSV file</span><input type="file" accept=".csv,text/csv" onChange={choose} disabled={busy} /></label>
      {busy && <p role="status">Checking your file…</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {result && (result.added
        ? <p role="status">Added {result.added} {result.added === 1 ? 'dish' : 'dishes'} to your menu.</p>
        : (
          <>
            <p role="status">{ready} of {result.rows.length} {result.rows.length === 1 ? 'dish is' : 'dishes are'} ready to add. Rows with a problem are left out; fix them in your sheet and upload it again.</p>
            <ul className="lines import-rows">
              {result.rows.map((row) => (
                <li key={row.line} className={row.error ? 'has-error' : undefined}>
                  {!row.error && <VegMark isVeg={row.is_veg} isEgg={row.is_egg} />}
                  <span className="grow">
                    {row.name || 'No name'}<br />
                    <small>Row {row.line}{!row.error && ` · ${row.category}`}</small>
                    {row.error && <><br /><strong className="error">{row.error}</strong></>}
                  </span>
                  {!row.error && <span className="amount">₹{row.price}</span>}
                </li>
              ))}
            </ul>
          </>
        ))}
      <div className="row">
        {result && !result.added && <button className="button" disabled={busy || !ready} onClick={add}>Add {ready} {ready === 1 ? 'dish' : 'dishes'}</button>}
        <button className="link" onClick={onClose}>{result?.added ? 'Done' : 'Cancel'}</button>
      </div>
    </section>
  );
}

/** Makes a combo from 2 to 4 dishes of the menu. Each dish counts at its lowest price; the combo must cost less. */
function ComboForm({ menu, onSave, onClose }) {
  const dishes = menu.filter((d) => !d.combo_of && d.daily_stock === null);
  const [chosen, setChosen] = useState(['', '', '', '']);
  const { busy, error, run } = useAction();
  const ids = chosen.filter(Boolean).map(Number);
  const worth = ids.reduce((sum, id) => sum + dishes.find((d) => d.id === id).price, 0);
  const pick = (i, value) => setChosen((list) => list.map((v, j) => (j === i ? value : v)));
  const submit = (e) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    run(() => onSave({ name: form.get('name'), dishIds: ids, price: Number(form.get('price')) }));
  };
  return (
    <form className="edit-form" onSubmit={submit}>
      <h3>Make a combo</h3>
      <Field label="Combo name" name="name" minLength={2} maxLength={80} placeholder="For example, Pizza meal for one" />
      {chosen.map((value, i) => (
        <label className="field" key={i}>
          <span>{`Dish ${i + 1}${i > 1 ? ' (optional)' : ''}`}</span>
          <select value={value} required={i < 2} onChange={(e) => pick(i, e.target.value)}>
            <option value="">{i < 2 ? 'Choose a dish' : 'None'}</option>
            {dishes.filter((d) => d.id === Number(value) || !ids.includes(d.id)).map((d) => <option key={d.id} value={d.id}>{d.name}, ₹{d.price}</option>)}
          </select>
        </label>
      ))}
      <Field label="Combo price (₹)" name="price" type="number" min={1} max={Math.max(worth - 1, 1)} hint={ids.length >= 2 ? `The dishes cost ₹${worth} on their own; the combo must cost less` : 'Choose at least two dishes'} />
      <p><small>Dishes with a daily stock cannot be in a combo. The combo is hidden from customers while any of its dishes is sold out.</small></p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row">
        <button className="button" disabled={busy || ids.length < 2}>Save combo</button>
        <button type="button" className="link" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}
