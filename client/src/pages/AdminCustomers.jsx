import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import Heading from '../Heading.jsx';
import { useAction, useLoad } from '../hooks.js';
import { RiskNote } from './Support.jsx';

export default function AdminCustomers() {
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const { data: customers, error, reload } = useLoad(`/admin/customers?q=${encodeURIComponent(q)}${onlyFlagged ? '&flagged=1' : ''}`);
  const action = useAction();
  const isAdmin = useAuth().user.role === 'admin';

  const clearFlag = (c) => {
    const note = prompt(`Why can ${c.name}'s refund flag be cleared? This is kept in the activity log.`);
    if (note !== null) action.run(async () => { await api(`/admin/customers/${c.id}/clear-risk`, { method: 'POST', body: { note } }); await reload(); });
  };

  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 250);
    return () => clearTimeout(timer);
  }, [text]);

  const allowCash = (c) => action.run(async () => {
    await api(`/admin/customers/${c.id}/allow-cash`, { method: 'POST' });
    await reload();
  });

  function setStatus(c, status) {
    if (status === 'blocked' && !confirm(`Block ${c.name}? They will be logged out and cannot order. Orders they already placed will continue.`)) return;
    action.run(async () => {
      await api(`/admin/customers/${c.id}`, { method: 'PATCH', body: { status } });
      await reload();
    });
  }

  return (
    <>
      <Heading>Customers</Heading>
      <label className="field customer-search"><span>Find by name, email or mobile</span><input type="search" maxLength={80} value={text} onChange={(e) => setText(e.target.value)} /></label>
      <div className="filters" role="group" aria-label="Which customers">
        <button className="chip" aria-pressed={!onlyFlagged} onClick={() => setOnlyFlagged(false)}>All</button>
        <button className="chip" aria-pressed={onlyFlagged} onClick={() => setOnlyFlagged(true)}>Flagged for refunds</button>
      </div>
      {(error || action.error) && <p className="error" role="alert">{error || action.error}</p>}
      {!customers && !error && <p role="status">Loading customers…</p>}
      {customers?.length === 0 && <p>{onlyFlagged ? 'No customers are flagged. A customer is flagged at 3 refunds, or 3 complaints about dishes, in 60 days.' : q ? 'No customers match this search.' : 'No customers have signed up yet.'}</p>}
      {customers?.length > 0 && (
        <div className="table-scroll">
          <table className="stack">
            <thead><tr><th>Name</th><th>Contact</th><th>Joined</th><th>Orders</th><th>Spent</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>
              {customers.map((c) => (
                <tr key={c.id}>
                  <td data-label="Name">{c.name}</td>
                  <td data-label="Contact">{c.phone}<br /><small>{c.email}</small></td>
                  <td data-label="Joined">{new Date(c.created_at).toLocaleDateString('en-IN', { dateStyle: 'medium' })}</td>
                  <td data-label="Orders">{c.orders}</td>
                  <td data-label="Spent">₹{c.spent.toLocaleString('en-IN')}</td>
                  <td data-label="Status"><span className={`status ${c.status}`}>{c.status === 'active' ? 'Active' : 'Blocked'}</span>{c.cash_off && <><br /><small>Cash on delivery off, {c.cod_refusals} refused</small></>}{c.risk.flagged && <RiskNote risk={c.risk} />}</td>
                  <td data-label="Action">{c.status === 'active'
                    ? <button className="link danger" disabled={action.busy} aria-label={`Block ${c.name}`} onClick={() => setStatus(c, 'blocked')}>Block</button>
                    : <button className="link" disabled={action.busy} aria-label={`Unblock ${c.name}`} onClick={() => setStatus(c, 'active')}>Unblock</button>}
                    {c.cash_off && <><br /><button className="link" disabled={action.busy} aria-label={`Allow cash on delivery for ${c.name}`} onClick={() => allowCash(c)}>Allow cash again</button></>}
                    {isAdmin && c.risk.flagged && <><br /><button className="link" disabled={action.busy} aria-label={`Clear refund flag for ${c.name}`} onClick={() => clearFlag(c)}>Clear flag</button></>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {customers?.length === 100 && <p>Showing the newest 100. Search to find others.</p>}
    </>
  );
}
