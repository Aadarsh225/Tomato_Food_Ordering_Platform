import { useState } from 'react';
import DailyChart, { dayLabel, rupees } from '../DailyChart.jsx';
import Heading from '../Heading.jsx';
import { useLoad } from '../hooks.js';

const ordersText = (n) => `${n} ${n === 1 ? 'order' : 'orders'}`;
const hourText = (h) => `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`;

function ratingTrend({ now, before }, days) {
  if (now === null || before === null || now === before) return before === null ? '' : `, the same as the ${days} days before`;
  return `, ${now > before ? 'up' : 'down'} from ${before.toFixed(1)} the ${days} days before`;
}

// What customers chose when they cancelled, as they saw it.
const CANCEL_WHY = { changed_mind: 'Changed their mind', mistake: 'Ordered by mistake', too_long: 'It was taking too long', wrong_details: 'Wrong address or dishes' };

/** How the restaurant is doing: sales by day, best dishes, busiest hours, ratings, pickups and returning customers. */
export default function KitchenInsights() {
  const [days, setDays] = useState(7);
  const { data, error } = useLoad(`/kitchen/insights?days=${days}`);
  const sales = data?.daily.reduce((sum, d) => sum + d.sales, 0);
  const orders = data?.daily.reduce((sum, d) => sum + d.orders, 0);
  const busiest = data?.hours[0]?.orders;
  const { ratings, customers, pickup, cancelled } = data ?? {};
  return (
    <>
      <Heading>Insights</Heading>
      {error && <p className="error" role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading insights…</p>}
      <div className="filters" role="group" aria-label="Period">
        {[7, 30].map((n) => <button key={n} className="chip" aria-pressed={days === n} onClick={() => setDays(n)}>Last {n} days</button>)}
      </div>
      {data && (
        <>
          <dl className="stats">
            <div><dt>Food sales</dt><dd>{rupees(sales)}</dd></div>
            <div><dt>Delivered orders</dt><dd>{orders}</dd></div>
            <div><dt>Average order</dt><dd>{orders ? rupees(Math.round(sales / orders)) : '–'}</dd></div>
            <div><dt>Rating</dt><dd>{ratings.now === null ? '–' : `${ratings.now.toFixed(1)} ★`}</dd></div>
          </dl>
          <section className="dash-section">
            <h2>Food sales per day</h2>
            <p>Menu prices of delivered orders, after your own deals. Delivery, fees and tax are left out.</p>
            {sales > 0 ? <DailyChart days={data.daily.map((d) => ({ day: d.day, amount: d.sales, note: ordersText(d.orders) }))} /> : <p>No sales in this period yet. Delivered orders will appear here.</p>}
            <details>
              <summary>Show as a table</summary>
              <table className="compact">
                <thead><tr><th>Day</th><th>Food sales</th><th>Orders</th></tr></thead>
                <tbody>{data.daily.map((d) => <tr key={d.day}><td>{dayLabel(d.day)}</td><td>{rupees(d.sales)}</td><td>{d.orders}</td></tr>)}</tbody>
              </table>
            </details>
          </section>
          <div className="dash-lists">
            <section>
              <h2>Top dishes</h2>
              {data.dishes.length === 0 && <p>No delivered orders in this period.</p>}
              <ul className="lines">{data.dishes.map((d) => <li key={d.name}><span className="grow">{d.name}<br /><small>{rupees(d.sales)}</small></span><span className="amount">{d.quantity} sold</span></li>)}</ul>
            </section>
            <section>
              <h2>Busiest hours</h2>
              {data.hours.length === 0 && <p>No delivered orders in this period.</p>}
              <ul className="lines hours">
                {data.hours.map((h) => (
                  <li key={h.hour}>
                    <span className="grow">{hourText(h.hour)} to {hourText((h.hour + 1) % 24)}<span className="meter" style={{ width: `${(h.orders / busiest) * 100}%` }} /></span>
                    <span className="amount">{ordersText(h.orders)}</span>
                  </li>
                ))}
              </ul>
            </section>
            <section>
              <h2>Ratings</h2>
              <p className="insight">{ratings.count === 0 ? 'No ratings in this period.' : `${ratings.now.toFixed(1)} ★ from ${ratings.count} ${ratings.count === 1 ? 'rating' : 'ratings'}${ratingTrend(ratings, days)}.`}</p>
            </section>
            <section>
              <h2>How your dishes are rated</h2>
              {data.dish_ratings.length === 0
                ? <p>No dishes were rated in this period.</p>
                : <>
                    <p>Lowest first. Customers see a dish's rating on the menu once 3 people have rated it.</p>
                    <ul className="lines">{data.dish_ratings.map((d) => <li key={d.id}><span className="grow">{d.name}<br /><small>{d.count} {d.count === 1 ? 'rating' : 'ratings'}</small></span><span className={d.rating < 3 ? 'amount danger' : 'amount'}>{d.rating.toFixed(1)} ★</span></li>)}</ul>
                  </>}
            </section>
            <section>
              <h2>Pickups</h2>
              {pickup.count === 0
                ? <p>No delivery agent rated a pickup in this period.</p>
                : <>
                    <p className="insight">Agents rated how ready and well packed your orders were {pickup.rating.toFixed(1)} ★, from {pickup.count} {pickup.count === 1 ? 'pickup' : 'pickups'}.</p>
                    {pickup.kept_waiting > 0 && <p className="insight">Kept an agent waiting: {pickup.kept_waiting} {pickup.kept_waiting === 1 ? 'time' : 'times'}.</p>}
                    {pickup.poor_packing > 0 && <p className="insight">Poorly packed: {pickup.poor_packing} {pickup.poor_packing === 1 ? 'time' : 'times'}.</p>}
                  </>}
            </section>
            <section>
              <h2>Cancelled by customers</h2>
              {cancelled.count === 0
                ? <p>No customer cancelled an order in this period.</p>
                : <>
                    <p className="insight">Customers cancelled {cancelled.count} {cancelled.count === 1 ? 'order' : 'orders'} before you accepted {cancelled.count === 1 ? 'it' : 'them'}.</p>
                    {Object.entries(CANCEL_WHY).filter(([key]) => cancelled[key] > 0).map(([key, label]) => <p key={key} className="insight">{label}: {cancelled[key]}</p>)}
                  </>}
            </section>
            <section>
              <h2>Customers</h2>
              <p className="insight">{customers.total === 0 ? 'No customers in this period.'
                : `${customers.returning} of ${customers.total} ${customers.total === 1 ? 'customer had' : 'customers had'} ordered from you before (${Math.round((customers.returning / customers.total) * 100)}%).`}</p>
              {customers.no_cutlery > 0 && <p className="insight">{customers.no_cutlery} of {customers.orders} orders asked for no cutlery.</p>}
            </section>
          </div>
        </>
      )}
    </>
  );
}
