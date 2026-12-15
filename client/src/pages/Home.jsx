import { Clock, Leaf, MapPin } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../api.js';

export default function Home() {
  const [restaurants, setRestaurants] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => { api('/restaurants').then(setRestaurants).catch((err) => setError(err.message)); }, []);

  return (
    <>
      <h1>What are you hungry for?</h1>
      <h2>Restaurants in Bhubaneswar</h2>
      {error && <p className="error" role="alert">{error}</p>}
      {!error && !restaurants && <p role="status">Loading restaurants…</p>}
      {restaurants?.length === 0 && <p>No restaurants are available yet.</p>}
      <ul className="grid">
        {restaurants?.map((r) => (
          <li key={r.id} className={r.is_open ? 'card' : 'card closed'}>
            <img src={r.image} alt="" width="640" height="480" />
            <h3>{r.name}</h3>
            <p>{r.cuisines}</p>
            <p className="meta">
              <span><Clock size={15} aria-hidden /> {r.eta_minutes} min</span>
              <span><MapPin size={15} aria-hidden /> {r.area}</span>
              <span>₹{r.cost_for_two} for two</span>
              {r.pure_veg && <span className="veg"><Leaf size={15} aria-hidden /> Pure veg</span>}
              {!r.is_open && <strong>Closed</strong>}
            </p>
          </li>
        ))}
      </ul>
    </>
  );
}
