import { useState } from 'react';
import { Link } from 'react-router-dom';
import DailyChart, { dayLabel, rupees } from '../DailyChart.jsx';
import Heading from '../Heading.jsx';
import { useLoad } from '../hooks.js';

const ordersText = (n) => `${n} ${n === 1 ? 'order' : 'orders'}`;

export default function AdminDashboard() {
  const [days, setDays] = useState(7);
  const { data, error } = useLoad(`/admin/dashboard?days=${days}`);
  const sales = data?.daily.reduce((sum, d) => sum + d.sales, 0);
  const orders = data?.daily.reduce((sum, d) => sum + d.orders, 0);
  const today = data?.daily.at(-1);
  return (
    <>
      <Heading>Dashboard</Heading>
      {error && <p className="error" role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading dashboard…</p>}
      {data && (
        <p className="now">
          <Link to="/admin">{ordersText(data.active_orders)} in progress{data.new_orders > 0 && `, ${data.new_orders} to confirm`}</Link>
          <Link to="/admin/agents">{data.online_agents} {data.online_agents === 1 ? 'agent' : 'agents'} online{data.pending_agents > 0 && `, ${data.pending_agents} to approve`}</Link>
          {data.open_requests > 0 && <Link to="/admin/support">{data.open_requests} {data.open_requests === 1 ? 'customer needs' : 'customers need'} help</Link>}
        </p>
      )}
      <div className="filters" role="group" aria-label="Period">
        {[7, 30].map((n) => <button key={n} className="chip" aria-pressed={days === n} onClick={() => setDays(n)}>Last {n} days</button>)}
      </div>
      {data && (
        <>
          <dl className="stats">
            <div><dt>Sales</dt><dd>{rupees(sales)}</dd></div>
            <div><dt>Delivered orders</dt><dd>{orders}</dd></div>
            <div><dt>Average order</dt><dd>{orders ? rupees(Math.round(sales / orders)) : '–'}</dd></div>
            <div><dt>Sales today</dt><dd>{rupees(today.sales)}</dd></div>
          </dl>
          <section className="dash-section">
            <h2>Sales per day</h2>
            <p>Totals of delivered orders, including delivery and tax.</p>
            {sales > 0 ? <DailyChart days={data.daily.map((d) => ({ day: d.day, amount: d.sales, note: ordersText(d.orders) }))} /> : <p>No sales in this period yet. Delivered orders will appear here.</p>}
            <details>
              <summary>Show as a table</summary>
              <table className="compact">
                <thead><tr><th>Day</th><th>Sales</th><th>Orders</th></tr></thead>
                <tbody>{data.daily.map((d) => <tr key={d.day}><td>{dayLabel(d.day)}</td><td>{rupees(d.sales)}</td><td>{d.orders}</td></tr>)}</tbody>
              </table>
            </details>
          </section>
          <div className="dash-lists">
            <section>
              <h2>Top restaurants</h2>
              {data.restaurants.length === 0 && <p>No delivered orders in this period.</p>}
              <ul className="lines">{data.restaurants.map((r) => <li key={r.id}><span className="grow">{r.name}<br /><small>{ordersText(r.orders)}</small></span><span className="amount">{rupees(r.sales)}</span></li>)}</ul>
            </section>
            <section>
              <h2>Top dishes</h2>
              {data.dishes.length === 0 && <p>No delivered orders in this period.</p>}
              <ul className="lines">{data.dishes.map((d) => <li key={`${d.name}-${d.restaurant_name}`}><span className="grow">{d.name}<br /><small>{d.restaurant_name}</small></span><span className="amount">{d.quantity} sold</span></li>)}</ul>
            </section>
          </div>
        </>
      )}
    </>
  );
}
