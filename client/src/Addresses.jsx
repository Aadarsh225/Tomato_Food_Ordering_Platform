import { useEffect, useState } from 'react';
import { api } from './api.js';
import { Field } from './AuthForm.jsx';

/** Saved addresses. Pass onSelect to let the customer choose one. */
export default function Addresses({ selectedId, onSelect }) {
  const [addresses, setAddresses] = useState(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/addresses')
      .then((list) => { setAddresses(list); if (list[0]) onSelect?.(list[0].id); })
      .catch((err) => setError(err.message));
  }, []);

  async function run(action) {
    setBusy(true);
    setError('');
    try { await action(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  function save(event) {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    run(async () => {
      const address = await api('/addresses', { method: 'POST', body });
      setAddresses((list) => [...list, address]);
      setAdding(false);
      onSelect?.(address.id);
    });
  }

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
          <li key={a.id}>
            <label>
              {onSelect && <input type="radio" name="address" checked={selectedId === a.id} onChange={() => onSelect(a.id)} />}
              <span><strong>{a.label}</strong><br />{a.line}, {a.area}</span>
            </label>
            <button className="link danger" disabled={busy} aria-label={`Remove ${a.label} address, ${a.line}`} onClick={() => remove(a)}>Remove</button>
          </li>
        ))}
      </ul>
      {error && <p className="error" role="alert">{error}</p>}
      {showForm ? (
        <form className="address-form" onSubmit={save}>
          <label className="field">
            <span>Save as</span>
            <select name="label"><option>Home</option><option>Work</option><option>Other</option></select>
          </label>
          <Field label="House number, building and street" name="line" autoComplete="street-address" minLength={5} maxLength={200} />
          <Field label="Area" name="area" autoComplete="address-level3" minLength={2} maxLength={80} placeholder="For example, Patia" />
          <div className="row">
            <button className="button" disabled={busy}>Save address</button>
            {addresses.length > 0 && <button type="button" className="link" onClick={() => setAdding(false)}>Cancel</button>}
          </div>
        </form>
      ) : <button className="button secondary" onClick={() => setAdding(true)}>Add an address</button>}
    </>
  );
}
