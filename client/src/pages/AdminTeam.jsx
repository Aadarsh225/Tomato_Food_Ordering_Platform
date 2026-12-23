import { useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Field } from '../AuthForm.jsx';
import ChangePassword from '../ChangePassword.jsx';
import Heading from '../Heading.jsx';
import { useAction, useLoad } from '../hooks.js';

/** Support staff: who they are, a way to add one, and blocking. */
export default function AdminTeam() {
  return (
    <>
      <Heading>Team</Heading>
      <p>Support staff can handle orders, help requests and customers. They cannot see payouts, reports, restaurants, coupons or settings, and their changes appear under Activity.</p>
      <TeamEditor path="/admin/team" empty="No support staff yet." addTitle="Add a support person" addLabel="Add to the team" />
    </>
  );
}

/** People with a login someone else made: the list with blocking, and a form to add one. Used for support staff and kitchen staff. */
export function TeamEditor({ path, empty, addTitle, addLabel }) {
  const { data: team, error, reload } = useLoad(path);
  const add = useAction();
  const block = useAction();
  const [added, setAdded] = useState('');
  const submit = (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const body = Object.fromEntries(new FormData(form));
    setAdded('');
    add.run(async () => {
      await api(path, { method: 'POST', body });
      form.reset();
      setAdded(`${body.name} can now log in with ${body.email} and the password you chose. Ask them to change it.`);
      await reload();
    });
  };
  const setStatus = (person, status) => {
    if (status === 'blocked' && !confirm(`Block ${person.name}? They are logged out at once.`)) return;
    block.run(async () => { await api(`${path}/${person.id}`, { method: 'PATCH', body: { status } }); await reload(); });
  };
  return (
    <>
      {(error || block.error) && <p className="error" role="alert">{error || block.error}</p>}
      {team?.length === 0 && <p>{empty}</p>}
      {team?.length > 0 && (
        <ul className="lines">
          {team.map((p) => (
            <li key={p.id}>
              <span className="grow"><strong>{p.name}</strong><br /><small>{p.email}, {p.phone}</small></span>
              <span className={`status ${p.status}`}>{p.status === 'active' ? 'Active' : 'Blocked'}</span>
              <button className={p.status === 'active' ? 'link danger' : 'link'} disabled={block.busy} onClick={() => setStatus(p, p.status === 'active' ? 'blocked' : 'active')}>
                {p.status === 'active' ? 'Block' : 'Let back in'}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className="edit-form" onSubmit={submit}>
        <h2>{addTitle}</h2>
        <Field label="Full name" name="name" minLength={2} maxLength={80} autoComplete="off" />
        <div className="pair">
          <Field label="Email" name="email" type="email" autoComplete="off" />
          <Field label="Mobile number" name="phone" type="tel" inputMode="numeric" pattern="[6-9][0-9]{9}" maxLength={10} autoComplete="off" />
        </div>
        <Field label="First password" name="password" type="password" minLength={8} maxLength={128} autoComplete="new-password" hint="Tell them in person, and ask them to change it" />
        {add.error && <p className="error" role="alert">{add.error}</p>}
        {added && <p role="status">{added}</p>}
        <div className="row"><button className="button" disabled={add.busy}>{addLabel}</button></div>
      </form>
    </>
  );
}

/** For admins and support staff: their details, their mobile number for login codes, and their password. */
export function StaffAccount() {
  const { user, refresh } = useAuth();
  const { busy, error, run } = useAction();
  const [saved, setSaved] = useState(false);
  const save = (event) => {
    event.preventDefault();
    const phone = new FormData(event.currentTarget).get('phone');
    setSaved(false);
    run(async () => { await api('/auth/phone', { method: 'PUT', body: { phone } }); await refresh(); setSaved(true); });
  };
  return (
    <>
      <Heading>Your account</Heading>
      <dl className="details"><dt>Name</dt><dd>{user.name}</dd><dt>Email</dt><dd>{user.email}</dd><dt>Role</dt><dd>{user.role === 'admin' ? 'Admin' : 'Support'}</dd></dl>
      <form className="edit-form" onSubmit={save}>
        <h2>Mobile number</h2>
        <Field label="Mobile number" name="phone" type="tel" inputMode="numeric" pattern="[6-9][0-9]{9}" maxLength={10} defaultValue={user.phone} hint="When text messages are set up, your login codes are sent here" />
        {error && <p className="error" role="alert">{error}</p>}
        {saved && <p role="status">Your number is saved.</p>}
        <div className="row"><button className="button" disabled={busy}>Save number</button></div>
      </form>
      <ChangePassword />
    </>
  );
}
