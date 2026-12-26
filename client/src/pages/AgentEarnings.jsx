import { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import DailyChart, { dayLabel, rupees } from '../DailyChart.jsx';
import { formatKm } from '../geo.js';
import Heading from '../Heading.jsx';
import { useLoad } from '../hooks.js';
import { paidOn } from './Partners.jsx';

const deliveriesText = (n) => `${n} ${n === 1 ? 'delivery' : 'deliveries'}`;
const weekday = (day) => new Date(`${day}T00:00`).toLocaleDateString('en-IN', { weekday: 'long' });
const indiaDay = (time) => new Date(time).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const clock = (time) => new Date(time).toLocaleTimeString('en-IN', { timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const sum = (days, key) => days.reduce((total, d) => total + d[key], 0);

/** The week's pay split by where it came from, and how many customers tipped. */
function Parts({ parts: p, count }) {
  const rows = [['Trip pay', p.trips], ['Tips', p.tips], ['Rush hour pay', p.rush], ['Rain and late night fees', p.fees], ['Goal bonuses', p.goals]].filter(([, amount], i) => i < 2 || amount > 0);
  return (
    <section className="earning-parts">
      <h2>Where it came from</h2>
      <ul className="lines">{rows.map(([label, amount]) => <li key={label}><span className="grow">{label}</span><span className="amount">{rupees(amount)}</span></li>)}</ul>
      <p>{p.tipped ? `${p.tipped} of ${count} customers tipped you, ${rupees(Math.round(p.tips / p.tipped))} on average. Tips are all yours.` : 'No tips this week. Customers can also tip after their food arrives.'}</p>
    </section>
  );
}

function Week({ data: { days, deliveries, parts } }) {
  const earned = sum(days, 'earned');
  const count = sum(days, 'deliveries');
  if (!count) return <p>No deliveries in this week.</p>;
  const worked = days.filter((d) => d.deliveries).reverse();
  return (
    <>
      <dl className="stats">
        <div><dt>Earned</dt><dd>{rupees(earned)}</dd></div>
        <div><dt>Deliveries</dt><dd>{count}</dd></div>
        <div><dt>Average each</dt><dd>{rupees(Math.round(earned / count))}</dd></div>
        <div><dt>Cash collected</dt><dd>{rupees(sum(days, 'cash'))}</dd></div>
      </dl>
      <p className="cash-note">Cash collected is what customers paid you for their orders. It is not part of your earnings.</p>
      <Parts parts={parts} count={count} />
      <DailyChart days={days.map((d) => ({ day: d.day, amount: d.earned, note: deliveriesText(d.deliveries) }))} />
      {worked.map((d) => (
        <section key={d.day} className="earning-day">
          <div className="job-head"><h2>{weekday(d.day)}, {dayLabel(d.day)}</h2><strong>{rupees(d.earned)} from {deliveriesText(d.deliveries)}{d.bonus > 0 && `, with a ${rupees(d.bonus)} goal bonus`}</strong></div>
          <ul className="lines">
            {deliveries.filter((o) => indiaDay(o.delivered_at) === d.day).map((o) => (
              <li key={o.id}>
                <span className="grow">{o.restaurant_name} to {o.area}<br /><small>{[`#${o.id}`, clock(o.delivered_at), o.distance_km !== null && formatKm(o.distance_km), o.cash !== null && `${rupees(o.cash)} cash`, o.tip > 0 && `${rupees(o.tip)} tip`, o.peak_pay > 0 && `${rupees(o.peak_pay)} rush hour`].filter(Boolean).join(', ')}</small></span>
                <span className="amount">{rupees(o.agent_earning)}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function Earnings() {
  const [weeksAgo, setWeeksAgo] = useState(0);
  const { data, error } = useLoad(`/agent/earnings?weeksAgo=${weeksAgo}`);
  return (
    <div className="agent">
      <Heading>Earnings</Heading>
      <div className="week-picker">
        <button className="button secondary" disabled={data ? !data.hasOlder : true} onClick={() => setWeeksAgo(weeksAgo + 1)} aria-label="Earlier week">Earlier</button>
        <p aria-live="polite"><strong>{['This week', 'Last week'][weeksAgo] ?? `${weeksAgo} weeks ago`}</strong>{data && <><br />{dayLabel(data.days[0].day)} to {dayLabel(data.days[6].day)}</>}</p>
        <button className="button secondary" disabled={weeksAgo === 0} onClick={() => setWeeksAgo(weeksAgo - 1)} aria-label="Later week">Later</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading earnings…</p>}
      {data?.paid && <p className="paid-note" role="status">Tomato paid you ₹{data.paid.amount - data.paid.cash_kept} for this week on {paidOn(data.paid)}{data.paid.reference && `, reference ${data.paid.reference}`}.{data.paid.cash_kept > 0 && ` ₹${data.paid.cash_kept} of your ₹${data.paid.amount} covered the customers' cash you held, so it counts as deposited.`}</p>}
      {data && !data.paid && weeksAgo > 0 && data.days.some((d) => d.earned > 0) && <p className="paid-note">Not paid yet. Tomato pays each week after it ends.</p>}
      {data && <Week data={data} />}
    </div>
  );
}

export default function AgentEarnings() {
  const { user } = useAuth();
  return user.status === 'active' ? <Earnings /> : <Navigate to="/agent" replace />;
}
