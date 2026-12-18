import { Clock, History, Leaf, List, Map as MapIcon, MapPin, Search, TrendingUp } from 'lucide-react';
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { closedText } from '../Bits.jsx';
import { FavouriteButton, useFavourites } from '../Favourites.jsx';
import { distanceKm, formatKm, hasPin } from '../geo.js';
import Heading from '../Heading.jsx';
import HomeShelves, { Shelf } from '../HomeShelves.jsx';
import { PlaceSelect, usePlace } from '../place.jsx';
import { Rating } from '../Ratings.jsx';
import { VegModeSwitch, useVegMode } from '../VegMode.jsx';

const CityMap = lazy(() => import('../CityMap.jsx'));

const sorts = {
  nearest: (a, b) => (a.km ?? Infinity) - (b.km ?? Infinity) || 0,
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
  return [params, set, (keepMap) => setParams(keepMap ? { view: 'map' } : {}, { replace: true })];
}

const RECENT_KEY = 'recent-searches';
const readRecent = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY)) ?? []; } catch { return []; } };
const kindLabels = { dish: 'Dish', restaurant: 'Restaurant', cuisine: 'Cuisine', recent: 'Recent search', popular: 'Popular' };
const kindIcons = { recent: History, popular: TrendingUp };

/** The search field. Empty, it suggests recent and popular searches; while typing, matching dishes, restaurants and cuisines. */
function SearchBox({ q, onSearch, veg }) {
  const [text, setText] = useState(q);
  const lastSent = useRef(q);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [found, setFound] = useState({ key: null, list: [] });
  const [recent, setRecent] = useState(readRecent);
  const navigate = useNavigate();
  const typed = text.trim();
  const key = `${typed}|${veg}`;

  // Follow changes made elsewhere, such as "Clear all", without overwriting typing.
  useEffect(() => {
    if (q !== lastSent.current) setText(q);
    lastSent.current = q;
  }, [q]);

  useEffect(() => {
    if (typed === lastSent.current) return;
    const timer = setTimeout(() => { lastSent.current = typed; onSearch(typed); }, 250);
    return () => clearTimeout(timer);
  }, [text]);

  useEffect(() => {
    if (!open) return;
    let stale = false;
    const timer = setTimeout(() => {
      api(`/restaurants/suggest?q=${encodeURIComponent(typed)}${veg ? '&veg=1' : ''}`)
        .then((list) => { if (!stale) setFound({ key, list }); })
        .catch(() => {});
    }, typed ? 150 : 0);
    return () => { stale = true; clearTimeout(timer); };
  }, [key, open]);

  const suggestions = found.key === key ? found.list : [];
  const options = typed ? suggestions : [...recent.map((name) => ({ kind: 'recent', name })), ...suggestions.filter((s) => !recent.includes(s.name))];
  const shown = open && options.length > 0;

  const remember = (value) => {
    const next = [value, ...recent.filter((old) => old.toLowerCase() !== value.toLowerCase())].slice(0, 5);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    setRecent(next);
  };
  const forget = () => { localStorage.removeItem(RECENT_KEY); setRecent([]); };
  const search = (value) => { setText(value); lastSent.current = value; onSearch(value); remember(value); };
  const choose = (option) => {
    setOpen(false);
    setActive(-1);
    if (option.kind !== 'restaurant') return search(option.name);
    remember(option.name);
    navigate(`/restaurants/${option.restaurant_id}`);
  };
  const onKeyDown = (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      const down = event.key === 'ArrowDown';
      if (options.length) setActive((i) => (down ? (i + 1) % options.length : (i <= 0 ? options.length : i) - 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (shown && options[active]) choose(options[active]);
      else if (typed) { search(typed); setOpen(false); }
    } else if (event.key === 'Escape' && shown) {
      // Otherwise the browser would also empty the field.
      event.preventDefault();
      setOpen(false);
      setActive(-1);
    }
  };

  return (
    <div className="search-box">
      <label className="search">
        <Search size={20} aria-hidden />
        <span className="sr-only">Search restaurants and dishes</span>
        <input type="search" role="combobox" aria-expanded={shown} aria-controls="search-options" aria-autocomplete="list"
          aria-activedescendant={shown && options[active] ? `search-option-${active}` : undefined}
          value={text} maxLength={80} placeholder="Search for biryani, pizza or a restaurant"
          onChange={(e) => { setText(e.target.value); setOpen(true); setActive(-1); }}
          onFocus={() => setOpen(true)} onBlur={() => { setOpen(false); setActive(-1); }} onKeyDown={onKeyDown} />
      </label>
      {shown && (
        <div className="suggestions">
          <ul role="listbox" id="search-options" aria-label="Suggestions">
            {options.map((option, index) => {
              const Icon = kindIcons[option.kind] ?? Search;
              return (
                <li key={`${option.kind}-${option.name}`} id={`search-option-${index}`} role="option" aria-selected={index === active}
                  onMouseDown={(e) => e.preventDefault()} onClick={() => choose(option)}>
                  {option.image ? <img src={option.image} alt="" width="40" height="40" /> : <span className="suggestion-icon"><Icon size={18} aria-hidden /></span>}
                  <span><strong>{option.name}</strong><small>{kindLabels[option.kind]}{option.detail && `, ${option.detail}`}</small></span>
                </li>
              );
            })}
          </ul>
          {!typed && recent.length > 0 && <button className="link" onMouseDown={(e) => e.preventDefault()} onClick={forget}>Clear recent searches</button>}
        </div>
      )}
    </div>
  );
}

function RestaurantCard({ r, favourites, as: Tag = 'li' }) {
  return (
    <Tag className={r.is_open ? 'card' : 'card closed'}>
      <Link to={`/restaurants/${r.id}`}>
        <img src={r.image} alt="" width="640" height="480" />
        {r.offer && <p className="offer-tag">{r.offer.percent_off}% off up to ₹{r.offer.max_discount}</p>}
        <h3>{r.name}</h3>
        <p>{r.cuisines}</p>
        {r.matched_dishes.length > 0 && <p className="match">Serves {r.matched_dishes.slice(0, 2).join(', ')}</p>}
        <p className="meta">
          <Rating value={r.rating} count={r.rating_count} />
          <span><Clock size={15} aria-hidden /> {r.eta_minutes} min</span>
          <span><MapPin size={15} aria-hidden /> {r.area}{r.km !== null && `, ${formatKm(r.km)}`}</span>
          <span>₹{r.cost_for_two} for two</span>
          {r.pure_veg && <span className="veg"><Leaf size={15} aria-hidden /> Pure veg</span>}
          {!r.is_open && <strong>{closedText(r)}</strong>}
        </p>
      </Link>
      <FavouriteButton favourites={favourites} restaurant={r} />
    </Tag>
  );
}

function RestaurantMap({ restaurants, home, favourites }) {
  const [selectedId, setSelectedId] = useState(null);
  const onMap = restaurants.filter(hasPin);
  const missing = restaurants.length - onMap.length;
  const selected = onMap.find((r) => r.id === selectedId);
  return (
    <div className="map-view">
      <Suspense fallback={<div className="map-frame"><p className="map large" role="status">Loading map…</p></div>}>
        <CityMap restaurants={onMap} home={home} selectedId={selectedId} onSelect={setSelectedId} />
      </Suspense>
      <div className="map-side" aria-live="polite">
        {selected ? <RestaurantCard r={selected} favourites={favourites} as="div" /> : <p>Choose a marker to see the restaurant.</p>}
        {missing > 0 && <p>{missing} {missing === 1 ? 'restaurant is' : 'restaurants are'} not on the map yet. Switch to the list to see {missing === 1 ? 'it' : 'them'}.</p>}
      </div>
    </div>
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
  const showMap = params.get('view') === 'map';
  const places = usePlace();
  const favourites = useFavourites();
  const onlyFavourites = params.has('favourites') && favourites.ids !== null;
  const filtered = [...params.keys()].some((key) => key !== 'view');
  const [vegMode] = useVegMode();

  useEffect(() => {
    let stale = false;
    setError('');
    api(`/restaurants?q=${encodeURIComponent(q)}${vegMode ? '&veg=1' : ''}`)
      .then((list) => { if (!stale) setRestaurants(list); })
      .catch((err) => { if (!stale) setError(err.message); });
    return () => { stale = true; };
  }, [q, vegMode]);

  const cuisinesOf = (r) => r.cuisines.split(',').map((name) => name.trim());
  // Keep the chosen cuisine listed even when the search has no results for it.
  const cuisines = [...new Set([...(restaurants ?? []).flatMap(cuisinesOf), cuisine])].filter(Boolean).sort();
  const shown = (restaurants ?? [])
    .filter((r) => (!cuisine || cuisinesOf(r).includes(cuisine)) && (!veg || r.pure_veg) && (!open || r.is_open) && (!onlyFavourites || favourites.ids.has(r.id)))
    .map((r) => ({ ...r, km: distanceKm(places.place, r) }))
    .sort(Object.hasOwn(sorts, sort) ? sorts[sort] : () => 0);
  const topRated = shown.filter((r) => r.is_open && r.rating >= 4).sort(sorts.rating).slice(0, 8);

  return (
    <>
      <Heading>What are you hungry for?</Heading>
      <PlaceSelect place={places} />
      <div className="search-row">
        <SearchBox q={q} veg={vegMode} onSearch={(value) => setFilter('q', value)} />
        <VegModeSwitch />
      </div>
      <div className="filters" role="group" aria-label="Filters">
        <select aria-label="Cuisine" value={cuisine} onChange={(e) => setFilter('cuisine', e.target.value)}>
          <option value="">All cuisines</option>
          {cuisines.map((name) => <option key={name}>{name}</option>)}
        </select>
        <select aria-label="Sort by" value={sort} onChange={(e) => setFilter('sort', e.target.value)}>
          <option value="">Recommended</option>
          <option value="nearest" disabled={!places.place}>Nearest first</option>
          <option value="rating">Highest rated</option>
          <option value="fastest">Fastest delivery</option>
          <option value="cheapest">Lowest cost</option>
        </select>
        <button className="chip" aria-pressed={veg} onClick={() => setFilter('veg', veg ? '' : '1')}>Pure veg</button>
        <button className="chip" aria-pressed={open} onClick={() => setFilter('open', open ? '' : '1')}>Open now</button>
        {favourites.ids && <button className="chip" aria-pressed={onlyFavourites} onClick={() => setFilter('favourites', onlyFavourites ? '' : '1')}>Favourites</button>}
        {filtered && <button className="link" onClick={() => clearFilters(showMap)}>Clear all</button>}
      </div>

      {!filtered && !showMap && (
        <>
          <HomeShelves />
          <Shelf title="Top rated" className="top-rated">{topRated.map((r) => <RestaurantCard key={r.id} r={r} favourites={favourites} />)}</Shelf>
        </>
      )}

      {error && <p className="error" role="alert">{error}</p>}
      {!error && !restaurants && <p role="status">Loading restaurants…</p>}
      {!error && restaurants && (
        <>
          <div className="title-row results">
          <h2 role="status">
            {shown.length === 0 ? 'No restaurants found' : `${shown.length} ${shown.length === 1 ? 'restaurant' : 'restaurants'} in Bhubaneswar`}
          </h2>
          <button className="button secondary" onClick={() => setFilter('view', showMap ? '' : 'map')}>
            {showMap ? <><List size={17} aria-hidden /> Show list</> : <><MapIcon size={17} aria-hidden /> Show map</>}
          </button>
          </div>
          {shown.length === 0 && <p>{onlyFavourites && !favourites.ids.size ? 'Choose the heart on a restaurant to keep it here.' : filtered ? 'Try another dish, or clear the search and filters.' : 'Please check back soon.'}</p>}
          {showMap
            ? <RestaurantMap restaurants={shown} home={places.place} favourites={favourites} />
            : <ul className="grid">{shown.map((r) => <RestaurantCard key={r.id} r={r} favourites={favourites} />)}</ul>}
        </>
      )}
    </>
  );
}
