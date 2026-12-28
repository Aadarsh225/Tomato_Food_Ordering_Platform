import { useEffect, useState } from 'react';
import { api } from './api.js';
import { Field } from './AuthForm.jsx';
import { hasPin } from './geo.js';
import PinPicker from './PinPicker.jsx';

/** Saved addresses. Pass onSelect to let the customer choose one, starting with preferredId. */
export default function Addresses({ selectedId, preferredId, onSelect, onPinMoved }) {
  const [addresses, setAddresses] = useState(null);
  const [adding, setAdding] = useState(false);
  const [pin, setPin] = useState(null);
  // The saved address whose pin is being moved.
  const [movingId, setMovingId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/addresses')
      .then((list) => { setAddresses(list); const first = list.find((a) => a.id === preferredId) ?? list[0]; if (first) onSelect?.(first.id); })
      .catch((err) => setError(err.message));
  }, []);

  async function run(action) {
    setBusy(true);
    setError('');
    try { await action(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  function save(event) {
    event.preventDefault();
    const body = { ...Object.fromEntries(new FormData(event.currentTarget)), ...pin };
    run(async () => {
      if (!pin) throw new Error('Move the map to put the pin on your building.');
      const address = await api('/addresses', { method: 'POST', body });
      setAddresses((list) => [...list, address]);
      setAdding(false);
      setPin(null);
      onSelect?.(address.id);
    });
  }

  const savePin = (address) => run(async () => {
    if (!pin) throw new Error('Move the map to put the pin on your building.');
    await api(`/addresses/${address.id}/pin`, { method: 'PUT', body: pin });
    setAddresses((list) => list.map((a) => (a.id === address.id ? { ...a, ...pin, pin_reported_at: null } : a)));
    setMovingId(null);
    onPinMoved?.();
  });
  const openPin = (address) => { setError(''); setAdding(false); setPin(hasPin(address) ? { lat: address.lat, lng: address.lng } : null); setMovingId(address.id); };
  const openForm = () => { setError(''); setMovingId(null); setPin(null); setAdding(true); };

  const editDirections = (address) => {
    const directions = prompt(`How should the delivery agent find ${address.line}? For example, a landmark or the floor.`, address.directions);
    if (directions === null) return;
    run(async () => {
      await api(`/addresses/${address.id}/directions`, { method: 'PUT', body: { directions } });
      setAddresses((list) => list.map((a) => (a.id === address.id ? { ...a, directions: directions.trim() } : a)));
    });
  };

  const remove = (address) => confirm(`Remove this address: ${address.line}?`) && run(async () => {
    await api(`/addresses/${address.id}`, { method: 'DELETE' });
    const left = addresses.filter((a) => a.id !== address.id);
    setAddresses(left);
    if (selectedId === address.id) onSelect?.(left[0]?.id ?? null);
  });

  if (!addresses) return error ? <p className="error" role="alert">{error}</p> : <p role="status">Loading addresses…</p>;
  const showForm = adding || addresses.length === 0;
  return (
    <>
      <ul className="options">
        {addresses.map((a) => (
          <li key={a.id} className={movingId === a.id ? 'moving' : undefined}>
            <label>
              {onSelect && <input type="radio" name="address" checked={selectedId === a.id} onChange={() => onSelect(a.id)} />}
              <span><strong>{a.label}</strong><br />{a.line}, {a.area}{a.directions && <><br /><small>{a.directions}</small></>}{!hasPin(a) && <><br /><small>Not on the map yet</small></>}{a.pin_reported_at && <><br /><small className="pin-warning">A delivery agent could not find you at this pin. Move it to your building.</small></>}</span>
            </label>
            {movingId !== a.id && <button className="link" aria-label={`${hasPin(a) ? 'Move' : 'Add'} pin for ${a.label} address, ${a.line}`} onClick={() => openPin(a)}>{hasPin(a) ? 'Move pin' : 'Add pin'}</button>}
            <button className="link" disabled={busy} aria-label={`Directions to ${a.label} address, ${a.line}`} onClick={() => editDirections(a)}>Directions</button>
            <button className="link danger" disabled={busy} aria-label={`Remove ${a.label} address, ${a.line}`} onClick={() => remove(a)}>Remove</button>
            {movingId === a.id && (
              <div className="move-pin">
                <PinPicker label={`Where is ${a.line}?`} value={pin} onChange={setPin} />
                <div className="row">
                  <button className="button" disabled={busy} onClick={() => savePin(a)}>Save pin</button>
                  <button className="link" onClick={() => setMovingId(null)}>Cancel</button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      {error && !showForm && <p className="error" role="alert">{error}</p>}
      {showForm ? (
        <form className="address-form" onSubmit={save}>
          <label className="field">
            <span>Save as</span>
            <select name="label"><option>Home</option><option>Work</option><option>Other</option></select>
          </label>
          <Field label="House number, building and street" name="line" autoComplete="street-address" minLength={5} maxLength={200} />
          <Field label="Area" name="area" autoComplete="address-level3" minLength={2} maxLength={80} placeholder="For example, Patia" />
          <Field label="Directions to reach (optional)" name="directions" required={false} maxLength={150} placeholder="For example, blue gate opposite the temple, second floor" />
          <PinPicker label="Where should we deliver?" value={pin} onChange={setPin} />
          {error && <p className="error" role="alert">{error}</p>}
          <div className="row">
            <button className="button" disabled={busy}>Save address</button>
            {addresses.length > 0 && <button type="button" className="link" onClick={() => setAdding(false)}>Cancel</button>}
          </div>
        </form>
      ) : <button className="button secondary" onClick={openForm}>Add an address</button>}
    </>
  );
}
