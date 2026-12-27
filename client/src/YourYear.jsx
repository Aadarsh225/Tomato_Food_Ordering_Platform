import { Link } from 'react-router-dom';
import { rupees } from './DailyChart.jsx';
import { useLoad } from './hooks.js';

const times = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The customer's year on Tomato so far; hidden until their first delivered order of the year. */
// shortcut: always this year (India time), so it is empty in the first days of January; add a year picker if customers ask.
export default function YourYear() {
  const { data } = useLoad('/account/year');
  if (!data?.orders) return null;
  return (
    <section className="your-year">
      <h2>Your {data.year} on Tomato</h2>
      <dl className="stats">
        <div><dt>Orders</dt><dd>{data.orders}</dd></div>
        <div><dt>Places</dt><dd>{data.places}</dd></div>
        <div><dt>Spent</dt><dd>{rupees(data.spent)}</dd></div>
        <div><dt>Saved</dt><dd>{rupees(data.saved)}</dd></div>
      </dl>
      <p>You ordered most from <Link to={`/restaurants/${data.top_restaurant.id}`}>{data.top_restaurant.name}</Link>, {times(data.top_restaurant.orders, 'time')}.
        {' '}Your dish of the year was {data.top_dish.name}, {times(data.top_dish.times, 'time')}.</p>
    </section>
  );
}
