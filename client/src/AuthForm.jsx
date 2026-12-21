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

/** Posts its fields to an auth endpoint and signs the user in; GuestOnly then redirects them. With onResult, hands over the answer instead. */
export default function AuthForm({ title, intro, image, endpoint, extra, submit, children, footer, onResult }) {
  const { setUser } = useAuth();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function onSubmit(event) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError('');
    try {
      const result = await api(endpoint, { method: 'POST', body: { ...fields, ...extra } });
      if (!onResult) return setUser(result);
      onResult(result);
      setBusy(false);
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
