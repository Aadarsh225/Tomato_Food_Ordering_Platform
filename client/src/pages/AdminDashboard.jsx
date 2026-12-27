import { useState } from 'react';
import { Link } from 'react-router-dom';
import DailyChart, { dayLabel, rupees } from '../DailyChart.jsx';
import { AdminCityPauses } from '../CityPauses.jsx';
import Heading from '../Heading.jsx';
import { api } from '../api.js';
import { useAction, useLoad } from '../hooks.js';

const ordersText = (n) => `${n} ${n === 1 ? 'order' : 'orders'}`;

export default function AdminDashboard() {
  const [days, setDays] = useState(7);
  const { data, error, reload } = useLoad(`/admin/dashboard?days=${days}`);
  const rain = useAction();
  const setRain = (on) => rain.run(async () => {
    await api('/admin/dashboard/rain', { method: 'PUT', body: { rain_fee_on: on } });
    await reload();
  });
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
      {data && (
        <div className="row rain">
          <p>{data.rain_fee_on ? 'Orders for delivery now have a rain fee. It goes to the delivery agent.' : 'No rain fee is being charged.'}</p>
          <button className="button secondary" disabled={rain.busy} onClick={() => setRain(!data.rain_fee_on)}>{data.rain_fee_on ? 'Stop the rain fee' : 'Start a rain fee'}</button>
        </div>
      )}
      {rain.error && <p className="error" role="alert">{rain.error}</p>}
      <AdminCityPauses />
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
            <p>Totals of delivered orders, including delivery, fees and tax. Tips and the agent's late night and rain fees are left out.</p>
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
