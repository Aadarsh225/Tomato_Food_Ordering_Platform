import { useState } from 'react';
import { api } from '../api.js';
import Heading from '../Heading.jsx';
import { useAction, useLoad } from '../hooks.js';
import { paidOn } from './Partners.jsx';

const weekText = (monday) => {
  const day = (offset) => new Date(Date.parse(`${monday}T00:00:00Z`) + offset * 86_400_000).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return `${day(0)} to ${day(6)}`;
};

/** One restaurant or agent: what they are owed, and either when it was paid or a way to mark it paid. */
function Party({ kind, party, week, count, reload }) {
  const [reference, setReference] = useState('');
  const { busy, error, run } = useAction();
  const toSend = party.to_send ?? party.amount;
  const kept = party.paid ? party.paid.cash_kept : party.amount - toSend;
  const pay = () => {
    const cashText = kept ? ` ₹${kept} of their ₹${party.amount} covers the customers' cash they hold, which will count as deposited.` : '';
    if (!confirm(`Mark ₹${toSend} as paid to ${party.name} for ${weekText(week)}?${cashText} Send the money first. This cannot be undone.`)) return;
    run(async () => { await api('/admin/payouts', { method: 'POST', body: { kind, id: party.id, week, reference } }); await reload(); });
  };
  return (
    <li>
      <span className="grow"><strong>{party.name}</strong><br /><small>{count}</small>
        {kept > 0 && <><br /><small>Earned ₹{party.amount.toLocaleString('en-IN')}, less ₹{kept.toLocaleString('en-IN')} of customers' cash {party.paid ? 'they held' : 'they hold'}</small></>}
      </span>
      <strong>₹{(party.paid ? party.paid.amount - party.paid.cash_kept : toSend).toLocaleString('en-IN')}</strong>
      {party.paid
        ? <span className="status active">Paid {paidOn(party.paid)}{party.paid.reference && ` · ${party.paid.reference}`}</span>
        : <span className="row">
            <input aria-label={`Payment reference for ${party.name}`} placeholder="Reference (optional)" maxLength={80} value={reference} onChange={(e) => setReference(e.target.value)} />
            <button className="button secondary" disabled={busy} onClick={pay}>Mark paid</button>
          </span>}
      {error && <p className="error" role="alert">{error}</p>}
    </li>
  );
}

export default function AdminPayouts() {
  const [week, setWeek] = useState('');
  const { data, error, reload } = useLoad(`/admin/payouts${week ? `?week=${week}` : ''}`);
  const list = (kind, parties, count) => (parties.length
    ? <ul className="lines payout-list">{parties.map((p) => <Party key={p.id} kind={kind} party={p} week={data.week} count={count(p.count)} reload={reload} />)}</ul>
    : <p>Nothing owed this week.</p>);
  const due = data && [...data.restaurants, ...data.agents].filter((p) => !p.paid).reduce((sum, p) => sum + (p.to_send ?? p.amount), 0);
  return (
    <>
      <Heading>Payouts</Heading>
      <p>Restaurants and delivery agents are paid for each week, Monday to Sunday, after it ends. Send the money from the bank first, then mark it paid here. They are told, and see it on their own pages. Customers' cash an agent still holds comes off their pay and then counts as deposited.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading payouts…</p>}
      {data && (
        <>
          <div className="filters">
            <select aria-label="Week" value={data.week} onChange={(e) => setWeek(e.target.value)}>
              {data.weeks.map((w, i) => <option key={w} value={w}>{weekText(w)}{i === 0 ? ' (last week)' : ''}</option>)}
            </select>
            <strong role="status">{due ? `₹${due.toLocaleString('en-IN')} still to pay` : 'All paid'}</strong>
          </div>
          <h2>Restaurants</h2>
          {list('restaurant', data.restaurants, (n) => `${n} delivered ${n === 1 ? 'order' : 'orders'}, after commission`)}
          <h2>Delivery agents</h2>
          {list('agent', data.agents, (n) => `${n} ${n === 1 ? 'delivery' : 'deliveries'}, with tips and bonuses`)}
        </>
      )}
    </>
  );
}
