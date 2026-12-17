import { useState } from 'react';
import { api } from './api.js';
import { Field } from './AuthForm.jsx';
import { useAction, useLoad } from './hooks.js';

const NewPassword = (props) => <Field name="password" type="text" autoComplete="off" minLength={8} maxLength={128} hint="8 or more characters. Share it with the restaurant; they can change it later." {...props} />;

/** Lets an admin give a restaurant its own login, reset its password or remove it. */
export default function RestaurantLogin({ restaurant: r }) {
  const path = `/admin/restaurants/${r.id}/login`;
  const { data: login, error: loadError, reload } = useLoad(path);
  // Which form is open: 'create', 'password' or none.
  const [form, setForm] = useState(null);
  const [message, setMessage] = useState('');
  const { busy, error, run } = useAction();

  const send = (url, method, body, done) => run(async () => {
    setMessage('');
    await api(url, { method, body });
    await reload();
    setForm(null);
    setMessage(done);
  });
  const submit = (url, method, done) => (event) => {
    event.preventDefault();
    send(url, method, Object.fromEntries(new FormData(event.currentTarget)), done);
  };
  const remove = () => confirm(`Remove the login for ${r.name}? They will be logged out, and you will handle their orders again.`)
    && send(path, 'DELETE', undefined, 'The login was removed.');
  const buttons = (label) => (
    <>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row">
        <button className="button" disabled={busy}>{label}</button>
        <button type="button" className="link" onClick={() => setForm(null)}>Cancel</button>
      </div>
    </>
  );

  return (
    <section>
      <div className="title-row menu-title"><h2>Restaurant login</h2></div>
      {loadError && <p className="error" role="alert">{loadError}</p>}
      {login === undefined && !loadError && <p role="status">Loading…</p>}
      {login === null && form !== 'create' && (
        <>
          <p>With a login, the restaurant accepts its own orders and edits its own menu. Until then, you do this for them.</p>
          <div className="row actions"><button className="button secondary" onClick={() => setForm('create')}>Create login</button></div>
        </>
      )}
      {login === null && form === 'create' && (
        <form className="edit-form" onSubmit={submit(path, 'POST', 'The login is ready. Send the email and password to the restaurant.')}>
          <Field label="Contact person" name="name" minLength={2} maxLength={80} autoFocus />
          <Field label="Email" name="email" type="email" maxLength={200} autoComplete="off" />
          <Field label="Mobile number" name="phone" type="tel" pattern="[6-9][0-9]{9}" maxLength={10} title="10-digit Indian mobile number" />
          <NewPassword label="Password" />
          {buttons('Create login')}
        </form>
      )}
      {login && (
        <>
          <p>{login.name}, {login.email}, {login.phone}</p>
          {form === 'password' ? (
            <form className="edit-form" onSubmit={submit(`${path}/password`, 'PUT', 'The password was changed and the restaurant was logged out.')}>
              <NewPassword label="New password" autoFocus />
              {buttons('Save password')}
            </form>
          ) : (
            <div className="row actions">
              <button className="button secondary" onClick={() => setForm('password')}>Set a new password</button>
              <button className="link danger" disabled={busy} onClick={remove}>Remove login</button>
            </div>
          )}
        </>
      )}
      {error && !form && <p className="error" role="alert">{error}</p>}
      <p role="status">{message}</p>
    </section>
  );
}
