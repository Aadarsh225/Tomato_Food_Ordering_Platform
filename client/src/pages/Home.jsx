import { Clock, Leaf, MapPin, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import Heading from '../Heading.jsx';
import { Rating } from '../Ratings.jsx';

const sorts = {
  rating: (a, b) => (b.rating ?? 0) - (a.rating ?? 0),
  fastest: (a, b) => a.eta_minutes - b.eta_minutes,
  cheapest: (a, b) => a.cost_for_two - b.cost_for_two,
};

/** Search and filters live in the URL, so they survive going back and can be shared. */
function useFilters() {
  const [params, setParams] = useSearchParams();
  const set = (key, value) => setParams((current) => {
    const next = new URLSearchParams(current);
    if (value) next.set(key, value);
    else next.delete(key);
    return next;
  }, { replace: true });
  return [params, set, () => setParams({}, { replace: true })];
}

function SearchBox({ q, onSearch }) {
  const [text, setText] = useState(q);
  const lastSent = useRef(q);

  // Follow changes made elsewhere, such as "Clear all", without overwriting typing.
  useEffect(() => {
    if (q !== lastSent.current) setText(q);
    lastSent.current = q;
  }, [q]);

  useEffect(() => {
    const value = text.trim();
    if (value === lastSent.current) return;
    const timer = setTimeout(() => { lastSent.current = value; onSearch(value); }, 250);
    return () => clearTimeout(timer);
  }, [text]);

  return (
    <label className="search">
      <Search size={20} aria-hidden />
      <span className="sr-only">Search restaurants and dishes</span>
      <input type="search" value={text} maxLength={80} placeholder="Search for biryani, pizza or a restaurant" onChange={(e) => setText(e.target.value)} />
    </label>
  );
}

function RestaurantCard({ r }) {
  return (
    <li className={r.is_open ? 'card' : 'card closed'}>
      <Link to={`/restaurants/${r.id}`}>
        <img src={r.image} alt="" width="640" height="480" />
        <h3>{r.name}</h3>
        <p>{r.cuisines}</p>
        {r.matched_dishes.length > 0 && <p className="match">Serves {r.matched_dishes.slice(0, 2).join(', ')}</p>}
        <p className="meta">
          <Rating value={r.rating} count={r.rating_count} />
          <span><Clock size={15} aria-hidden /> {r.eta_minutes} min</span>
          <span><MapPin size={15} aria-hidden /> {r.area}</span>
          <span>₹{r.cost_for_two} for two</span>
          {r.pure_veg && <span className="veg"><Leaf size={15} aria-hidden /> Pure veg</span>}
          {!r.is_open && <strong>Closed now</strong>}
        </p>
      </Link>
    </li>
  );
}

export default function Home() {
  const [params, setFilter, clearFilters] = useFilters();
  const [restaurants, setRestaurants] = useState(null);
  const [error, setError] = useState('');
  const q = params.get('q') ?? '';
  const cuisine = params.get('cuisine') ?? '';
  const veg = params.has('veg');
  const open = params.has('open');
  const sort = params.get('sort') ?? '';

  useEffect(() => {
    let stale = false;
    setError('');
    api(`/restaurants?q=${encodeURIComponent(q)}`)
      .then((list) => { if (!stale) setRestaurants(list); })
      .catch((err) => { if (!stale) setError(err.message); });
    return () => { stale = true; };
  }, [q]);

  const cuisinesOf = (r) => r.cuisines.split(',').map((name) => name.trim());
  // Keep the chosen cuisine listed even when the search has no results for it.
  const cuisines = [...new Set([...(restaurants ?? []).flatMap(cuisinesOf), cuisine])].filter(Boolean).sort();
  const shown = (restaurants ?? [])
    .filter((r) => (!cuisine || cuisinesOf(r).includes(cuisine)) && (!veg || r.pure_veg) && (!open || r.is_open))
    .sort(Object.hasOwn(sorts, sort) ? sorts[sort] : () => 0);

  return (
    <>
      <Heading>What are you hungry for?</Heading>
      <SearchBox q={q} onSearch={(value) => setFilter('q', value)} />
      <div className="filters" role="group" aria-label="Filters">
        <select aria-label="Cuisine" value={cuisine} onChange={(e) => setFilter('cuisine', e.target.value)}>
          <option value="">All cuisines</option>
          {cuisines.map((name) => <option key={name}>{name}</option>)}
        </select>
        <select aria-label="Sort by" value={sort} onChange={(e) => setFilter('sort', e.target.value)}>
          <option value="">Recommended</option>
          <option value="rating">Highest rated</option>
          <option value="fastest">Fastest delivery</option>
          <option value="cheapest">Lowest cost</option>
        </select>
        <button className="chip" aria-pressed={veg} onClick={() => setFilter('veg', veg ? '' : '1')}>Pure veg</button>
        <button className="chip" aria-pressed={open} onClick={() => setFilter('open', open ? '' : '1')}>Open now</button>
        {params.size > 0 && <button className="link" onClick={clearFilters}>Clear all</button>}
      </div>

      {error && <p className="error" role="alert">{error}</p>}
      {!error && !restaurants && <p role="status">Loading restaurants…</p>}
      {!error && restaurants && (
        <>
          <h2 role="status">
            {shown.length === 0 ? 'No restaurants found' : `${shown.length} ${shown.length === 1 ? 'restaurant' : 'restaurants'} in Bhubaneswar`}
          </h2>
          {shown.length === 0 && <p>{params.size > 0 ? 'Try another dish, or clear the search and filters.' : 'Please check back soon.'}</p>}
          <ul className="grid">{shown.map((r) => <RestaurantCard key={r.id} r={r} />)}</ul>
        </>
      )}
    </>
  );
}
