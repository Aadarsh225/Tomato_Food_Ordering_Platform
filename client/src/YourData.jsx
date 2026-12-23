import { useState } from 'react';
import { api } from './api.js';
import { useAuth } from './auth.jsx';
import { Field } from './AuthForm.jsx';
import { useAction } from './hooks.js';

/** A customer's own data: download all of it, or delete the account. */
export default function YourData() {
  const { setUser } = useAuth();
  const [deleting, setDeleting] = useState(false);
  const { busy, error, run } = useAction();
  const remove = (event) => {
    event.preventDefault();
    const { password } = Object.fromEntries(new FormData(event.currentTarget));
    if (!confirm('Delete your Tomato account for good? This cannot be undone.')) return;
    run(async () => {
      await api('/auth/delete-account', { method: 'POST', body: { password } });
      setUser(null);
    });
  };
  return (
    <section className="saved">
      <h2>Your data</h2>
      <p>Download a copy of everything Tomato keeps about you: your profile, addresses, orders, reviews, wallet, bookings and help requests.</p>
      <p><a className="button secondary" href="/api/account/data" download>Download my data</a></p>
      {deleting ? (
        <form className="edit-form" onSubmit={remove}>
          <p>Deleting your account removes your name, email, mobile number, addresses, saved restaurants, chats and notifications, and logs you out everywhere.
            Past orders and reviews stay for the restaurants' records, with nothing that says they were yours. <strong>Any money left in your wallet is lost.</strong></p>
          <Field label="Your password" name="password" type="password" autoComplete="current-password" maxLength={128} autoFocus />
          {error && <p className="error" role="alert">{error}</p>}
          <div className="row">
            <button className="button" disabled={busy}>Delete my account</button>
            <button type="button" className="link" onClick={() => setDeleting(false)}>Cancel</button>
          </div>
        </form>
      ) : <p><button className="link danger" onClick={() => setDeleting(true)}>Delete my account</button></p>}
    </section>
  );
}
