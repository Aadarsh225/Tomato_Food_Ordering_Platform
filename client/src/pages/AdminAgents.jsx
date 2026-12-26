import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { clock } from '../Bits.jsx';
import { useAction } from '../hooks.js';
import { cityName } from '../geo.js';
import Heading from '../Heading.jsx';
import { useLiveReload } from '../live.jsx';
import { Rating } from '../Ratings.jsx';

const statusLabels = { pending: 'Waiting for approval', active: 'Approved', blocked: 'Blocked' };
const PAPERS = { licence: 'Licence', vehicle: 'RC' };
const PAPER_STATUS = { pending: ['pending', 'To check'], approved: ['active', 'Approved'], declined: ['blocked', 'Declined'] };

/** One of an agent's documents: open the photo, then approve it or say what is wrong. */
function Paper({ agent, doc, onDone }) {
  const [declining, setDeclining] = useState(false);
  const [note, setNote] = useState('');
  const { busy, error, run } = useAction();
  const answer = (approve) => run(async () => { await api(`/admin/agents/${agent.id}/documents/${doc.kind}`, { method: 'POST', body: { approve, note } }); setDeclining(false); await onDone(); });
  const [cls, label] = doc.expired ? ['blocked', 'Expired'] : PAPER_STATUS[doc.status];
  return (
    <li>
      <strong>{PAPERS[doc.kind]}</strong> {doc.number}<br />
      <small>Until {doc.expires_on}</small> · <span className={`status ${cls}`}>{label}</span>{' '}
      <a href={`/api/admin/agents/${agent.id}/documents/${doc.kind}/file`} target="_blank" rel="noreferrer">View photo<span className="sr-only"> of {agent.name}'s {PAPERS[doc.kind]}</span></a>
      {doc.status === 'pending' && !declining && (
        <span className="row">
          <button className="button secondary" disabled={busy} onClick={() => answer(true)}>Approve {PAPERS[doc.kind]}</button>
          <button className="link danger" disabled={busy} onClick={() => setDeclining(true)}>Decline</button>
        </span>
      )}
      {declining && (
        <form className="row" onSubmit={(e) => { e.preventDefault(); answer(false); }}>
          <input aria-label={`What is wrong with ${agent.name}'s ${PAPERS[doc.kind]}`} placeholder="What is wrong" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} required />
          <button className="button secondary" disabled={busy || !note.trim()}>Decline</button>
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </li>
  );
}

export default function AdminAgents() {
  const [agents, setAgents] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');

  const load = () => api('/admin/agents').then(setAgents).catch((err) => setError(err.message));
  useEffect(() => { load(); }, []);
  useLiveReload(load);

  async function setStatus(agent, status) {
    const action = agent.status === 'pending' ? 'Reject' : 'Block';
    if (status === 'blocked' && !confirm(`${action} ${agent.name}? They will be logged out and cannot log in unless you unblock them.`)) return;
    setBusyId(agent.id);
    setError('');
    try {
      const updated = await api(`/admin/agents/${agent.id}`, { method: 'PATCH', body: { status } });
      setAgents((list) => list.map((a) => (a.id === updated.id ? updated : a)));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <Heading>Delivery agents</Heading>
      {error && <p className="error" role="alert">{error}</p>}
      {!agents && !error && <p role="status">Loading delivery agents…</p>}
      {agents?.length === 0 && <p>No one has applied yet. New applications appear here for approval.</p>}
      {agents?.length > 0 && (
        <div className="table-scroll">
          <table className="stack">
            <thead><tr><th>Name</th><th>Contact</th><th>Vehicle and city</th><th>Papers</th><th>Rating</th><th>Cash in hand</th><th>Applied</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>
              {agents.map((a) => (
                <tr key={a.id}>
                  <td data-label="Name">{a.name}</td>
                  <td data-label="Contact">{a.phone}<br /><small>{a.email}</small></td>
                  <td data-label="Vehicle">{a.vehicle}<br /><small>{cityName(a.city)}</small></td>
                  <td data-label="Papers">{a.documents.length ? <ul className="papers">{a.documents.map((d) => <Paper key={d.kind} agent={a} doc={d} onDone={load} />)}</ul> : <small>Not uploaded yet</small>}</td>
                  <td data-label="Rating"><Rating value={a.rating} /></td>
                  <td data-label="Cash in hand">₹{a.cash_in_hand.toLocaleString('en-IN')}{a.cash_in_hand >= 2500 && <><br /><small>Over the limit</small></>}</td>
                  <td data-label="Applied">{new Date(a.created_at).toLocaleDateString('en-IN', { dateStyle: 'medium' })}</td>
                  <td data-label="Status"><span className={`status ${a.status}`}>{statusLabels[a.status]}</span>{a.status === 'active' && <><br /><small>{a.is_busy ? 'On a delivery' : a.break_until ? `On a break until ${clock(a.break_until)}` : a.is_online ? 'Online' : 'Offline'}</small></>}</td>
                  <td data-label="Action" className="actions">
                    {a.status !== 'active' && (
                      <button className="button" disabled={busyId === a.id} onClick={() => setStatus(a, 'active')}>
                        {a.status === 'pending' ? 'Approve' : 'Unblock'}
                      </button>
                    )}
                    {a.status !== 'blocked' && (
                      <button className="link danger" disabled={busyId === a.id} onClick={() => setStatus(a, 'blocked')}>
                        {a.status === 'pending' ? 'Reject' : 'Block'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
