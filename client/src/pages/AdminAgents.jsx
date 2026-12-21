import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { cityName } from '../geo.js';
import Heading from '../Heading.jsx';
import { useLiveReload } from '../live.jsx';
import { Rating } from '../Ratings.jsx';

const statusLabels = { pending: 'Waiting for approval', active: 'Approved', blocked: 'Blocked' };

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
            <thead><tr><th>Name</th><th>Contact</th><th>Vehicle and city</th><th>Rating</th><th>Cash in hand</th><th>Applied</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>
              {agents.map((a) => (
                <tr key={a.id}>
                  <td data-label="Name">{a.name}</td>
                  <td data-label="Contact">{a.phone}<br /><small>{a.email}</small></td>
                  <td data-label="Vehicle">{a.vehicle}<br /><small>{cityName(a.city)}</small></td>
                  <td data-label="Rating"><Rating value={a.rating} /></td>
                  <td data-label="Cash in hand">₹{a.cash_in_hand.toLocaleString('en-IN')}{a.cash_in_hand >= 2500 && <><br /><small>Over the limit</small></>}</td>
                  <td data-label="Applied">{new Date(a.created_at).toLocaleDateString('en-IN', { dateStyle: 'medium' })}</td>
                  <td data-label="Status"><span className={`status ${a.status}`}>{statusLabels[a.status]}</span>{a.status === 'active' && <><br /><small>{a.is_busy ? 'On a delivery' : a.is_online ? 'Online' : 'Offline'}</small></>}</td>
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
