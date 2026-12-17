import { useState } from 'react';
import { api } from './api.js';
import { Field } from './AuthForm.jsx';
import { useAction } from './hooks.js';

export default function ChangePassword() {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();
  const submit = (event) => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    run(async () => {
      await api('/auth/password', { method: 'POST', body });
      setOpen(false);
      setSaved(true);
    });
  };
  return (
    <section className="saved">
      <h2>Password</h2>
      {open ? (
        <form className="edit-form" onSubmit={submit}>
          <Field label="Current password" name="current" type="password" autoComplete="current-password" maxLength={128} autoFocus />
          <Field label="New password" name="password" type="password" autoComplete="new-password" minLength={8} maxLength={128} hint="8 or more characters" />
          {error && <p className="error" role="alert">{error}</p>}
          <div className="row">
            <button className="button" disabled={busy}>Save password</button>
            <button type="button" className="link" onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </form>
      ) : <button className="button secondary" onClick={() => { setSaved(false); setOpen(true); }}>Change password</button>}
      <p role="status">{saved && 'Your password was changed. Other devices were logged out.'}</p>
    </section>
  );
}
