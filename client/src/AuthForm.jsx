import { useState } from 'react';
import { api } from './api.js';
import { useAuth } from './auth.jsx';
import Heading from './Heading.jsx';

export function Field({ label, hint, ...input }) {
  return (
    <label className="field">
      <span>{label}</span>
      <input required {...input} />
      {hint && <small>{hint}</small>}
    </label>
  );
}

/** Posts its fields to an auth endpoint and signs the user in; GuestOnly then redirects them. */
export default function AuthForm({ title, intro, image, endpoint, extra, submit, children, footer }) {
  const { setUser } = useAuth();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function onSubmit(event) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError('');
    try {
      setUser(await api(endpoint, { method: 'POST', body: { ...fields, ...extra } }));
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <form onSubmit={onSubmit}>
        <Heading>{title}</Heading>
        {intro && <p>{intro}</p>}
        {children}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="button" disabled={busy}>{busy ? 'Please wait…' : submit}</button>
        <div className="auth-footer">{footer}</div>
      </form>
      <img src={image} alt="" />
    </div>
  );
}
