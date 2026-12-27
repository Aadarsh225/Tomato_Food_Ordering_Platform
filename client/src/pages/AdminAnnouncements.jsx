import { api } from '../api.js';
import { Field } from '../AuthForm.jsx';
import Heading from '../Heading.jsx';
import { useAction, useLoad } from '../hooks.js';

const AUDIENCES = { agents: 'every delivery agent', restaurants: 'every restaurant login' };
const when = (at) => new Date(at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** Messages to every agent or every restaurant, sent to their notification bell. */
export default function AdminAnnouncements() {
  const { data: sent, error, reload } = useLoad('/admin/announcements');
  const { busy, error: sendError, run } = useAction();
  const send = (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const body = Object.fromEntries(new FormData(form));
    if (!window.confirm(`Send "${body.title}" to ${AUDIENCES[body.audience]}?`)) return;
    run(async () => { await api('/admin/announcements', { method: 'POST', body }); form.reset(); await reload(); });
  };
  return (
    <>
      <Heading>Announcements</Heading>
      <p>Tell every active delivery agent, or every restaurant owner and their staff, something at once. It arrives in their notification bell and can't be taken back.</p>
      <form className="edit-form" onSubmit={send}>
        <label className="field">
          <span>Send to</span>
          <select name="audience" defaultValue="agents">
            <option value="agents">Delivery agents</option>
            <option value="restaurants">Restaurants</option>
          </select>
        </label>
        <Field label="Title" name="title" maxLength={80} placeholder="Heavy rain this evening" />
        <label className="field"><span>Message (optional)</span><textarea name="body" rows={3} maxLength={500} placeholder="Rush pay is on from 6 pm. Ride carefully." /></label>
        {sendError && <p className="error" role="alert">{sendError}</p>}
        <div className="row"><button className="button" disabled={busy}>Send announcement</button></div>
      </form>
      <h2>Sent</h2>
      {error && <p className="error" role="alert">{error}</p>}
      {!sent && !error && <p role="status">Loading announcements…</p>}
      {sent?.length === 0 && <p>No announcements yet.</p>}
      <ul className="lines admin-list announcements">
        {sent?.map((a) => (
          <li key={a.id}>
            <span className="grow">
              <strong>{a.title}</strong>{a.body && <><br />{a.body}</>}
              <br /><small>To {a.recipients} {a.audience === 'agents' ? 'agent' : 'restaurant login'}{a.recipients === 1 ? '' : 's'}, {when(a.created_at)}{a.sent_by && ` by ${a.sent_by}`}</small>
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}
