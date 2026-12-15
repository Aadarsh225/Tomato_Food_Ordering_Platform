import { Clock, Leaf, MapPin } from 'lucide-react';
import { useEffect, useState } from 'react';

export default function App() {
  const [restaurants, setRestaurants] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    fetch('/api/restaurants')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(res.statusText))))
      .then(setRestaurants)
      .catch(() => setFailed(true));
  }, []);

  return (
    <>
      <header className="topbar wrap">
        <a className="brand" href="/"><img src="/tomato.svg" alt="" />tomato</a>
        <span className="place"><MapPin size={17} aria-hidden /> Bhubaneswar</span>
      </header>
      <main className="wrap">
        <h1>What are you hungry for?</h1>
        <h2>Restaurants near you</h2>
        {failed && <p role="alert">We could not load restaurants. Refresh the page to try again.</p>}
        {!failed && !restaurants && <p role="status">Loading restaurants…</p>}
        {restaurants?.length === 0 && <p>No restaurants are available yet.</p>}
        <ul className="grid">
          {restaurants?.map((r) => (
            <li key={r.id} className={r.is_open ? 'card' : 'card closed'}>
              <img src={r.image} alt="" width="640" height="480" />
              <h3>{r.name}</h3>
              <p>{r.cuisines}</p>
              <p className="meta">
                <span><Clock size={15} aria-hidden /> {r.eta_minutes} min</span>
                <span>₹{r.cost_for_two} for two</span>
                {r.pure_veg && <span className="veg"><Leaf size={15} aria-hidden /> Pure veg</span>}
                {!r.is_open && <strong>Closed</strong>}
              </p>
            </li>
          ))}
        </ul>
      </main>
    </>
  );
}
