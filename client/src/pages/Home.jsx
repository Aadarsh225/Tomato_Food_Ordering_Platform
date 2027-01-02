import { History, List, Map as MapIcon, Search, TrendingUp } from 'lucide-react';
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useFavouriteDishes, useFavourites, useHiddenRestaurants } from '../Favourites.jsx';
import { cityName, distanceKm, etaAt, hasPin } from '../geo.js';
import Heading from '../Heading.jsx';
import HomeShelves, { Shelf } from '../HomeShelves.jsx';
import { PlaceSelect, usePlace } from '../place.jsx';
import { PauseNotice } from '../CityPauses.jsx';
import RestaurantCard from '../RestaurantCard.jsx';
import { CollectionsShelf } from './Collections.jsx';
import { MenuItem } from './Restaurant.jsx';
import { useLoad } from '../hooks.js';
import { QuickRate } from '../Ratings.jsx';
import { VegModeSwitch, useVegQuery } from '../VegMode.jsx';
import { translate as t } from '../lang.jsx';
import { recentlyViewed } from '../recent.js';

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
    // Checked again when it fires, in case a suggestion was chosen in the meantime.
    const timer = setTimeout(() => { if (typed === lastSent.current) return; lastSent.current = typed; onSearch(typed); }, 250);
    return () => clearTimeout(timer);
  }, [text]);

  useEffect(() => {
    if (!open) return;
    let stale = false;
    const timer = setTimeout(() => {
      api(`/restaurants/suggest?q=${encodeURIComponent(typed)}${veg ? `&${veg}` : ''}`)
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
    // Stops a search still waiting to run from taking over the page after this.
    lastSent.current = typed;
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
          value={text} maxLength={80} placeholder={t('Search for biryani, pizza or a restaurant')}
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

const DISH_FILTERS = [['tags', 'healthy', 'Healthy'], ['tags', 'spicy', 'Spicy'], ['tags', 'jain', 'Jain'], ['without', 'nuts', 'No nuts'], ['without', 'dairy', 'No dairy'], ['without', 'gluten', 'No gluten']];

/** Dishes the customer saved with the heart, to add to the cart again in one tap. */
function FavouriteDishes() {
  const favouriteDishes = useFavouriteDishes();
  if (!favouriteDishes.dishes?.length) return null;
  return (
    <section className="favourite-dishes">
      <h2>{t('Your favourite dishes')}</h2>
      <ul className="menu dish-results">
        {favouriteDishes.dishes.map((d) => (
          <MenuItem
            key={d.id}
            item={d}
            restaurant={{ id: d.restaurant_id, name: d.restaurant_name, taking_orders: d.taking_orders }}
            from={<p className="from"><Link to={`/restaurants/${d.restaurant_id}?tab=menu`}>{d.restaurant_name}</Link>, {d.restaurant_area}{!d.is_open && ' · closed now'}</p>}
            favouriteDishes={favouriteDishes}
          />
        ))}
      </ul>
    </section>
  );
}

/** Matching dishes from every restaurant, each with its Add button. */
function DishResults({ q, veg, params, setFilter, city }) {
  const chosen = (key) => (params.get(key) ?? '').split(',').filter(Boolean);
  const toggle = (key, tag) => {
    const list = chosen(key);
    setFilter(key, (list.includes(tag) ? list.filter((t) => t !== tag) : [...list, tag]).join(','));
  };
  const { data: found, error } = useLoad(`/restaurants/dishes?q=${encodeURIComponent(q)}${veg ? `&${veg}` : ''}&tags=${chosen('tags')}&without=${chosen('without')}`);
  const dishes = found?.filter((d) => d.city === city);
  return (
    <>
      <div className="filters" role="group" aria-label="Dish filters">
        {DISH_FILTERS.map(([key, tag, label]) => <button key={label} className="chip" aria-pressed={chosen(key).includes(tag)} onClick={() => toggle(key, tag)}>{label}</button>)}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {!dishes && !error && <p role="status">Loading dishes…</p>}
      {dishes && <h2 role="status">{dishes.length === 0 ? 'No dishes found' : `${dishes.length} ${dishes.length === 1 ? 'dish' : 'dishes'}`}</h2>}
      {dishes?.length === 0 && <p>Try another dish, or fewer filters.</p>}
      <ul className="menu dish-results">
        {dishes?.map((d) => (
          <MenuItem
            key={d.id}
            item={d}
            restaurant={{ id: d.restaurant_id, name: d.restaurant_name, taking_orders: d.taking_orders }}
            from={<p className="from"><Link to={`/restaurants/${d.restaurant_id}?tab=menu`}>{d.restaurant_name}</Link>, {d.restaurant_area} · {d.eta_minutes} min{!d.is_open && ' · closed now'}</p>}
          />
        ))}
      </ul>
    </>
  );
}

const NEAR_KM = 10;
const SHELF_SIZE = 8;

/** Rows picked for this customer: their favourite kind of food, what is popular nearby this week, and new restaurants. */
function PickShelves({ restaurants, favourites, near }) {
  const { data } = useLoad('/restaurants/picks');
  if (!data) return null;
  const byId = new Map(restaurants.map((r) => [r.id, r]));
  const pick = (ids) => ids.map((id) => byId.get(id)).filter(Boolean);
  const cards = (list) => list.slice(0, SHELF_SIZE).map((r) => <RestaurantCard key={r.id} r={r} favourites={favourites} />);
  return (
    <>
      <Shelf title="Recently viewed" className="picks">{cards(pick(recentlyViewed()))}</Shelf>
      {data.because && <Shelf title={`Because you ordered ${data.because.food}`} className="picks">{cards(pick(data.because.ids).sort((a, b) => b.is_open - a.is_open))}</Shelf>}
      <Shelf title={near ? 'Trending near you this week' : 'Trending this week'} className="picks">{cards(pick(data.trending).filter((r) => !near || r.km <= NEAR_KM))}</Shelf>
      <Shelf title="New on Tomato" className="picks">{cards(pick(data.new))}</Shelf>
    </>
  );
}

/** A random ID kept by this browser, so a logged-out visitor is counted once. */
function visitorId() {
  let id = localStorage.getItem('tomato.visitor');
  if (!id) localStorage.setItem('tomato.visitor', (id = crypto.randomUUID()));
  return id;
}
const reportSponsored = (kind, restaurantIds) => api('/sponsored', { method: 'POST', body: { kind, restaurantIds, visitor: visitorId() } }).catch(() => {});

/** Paid placements, labelled on each card. Tells Tomato who saw them and who tapped, for the restaurant's results. */
function SponsoredShelf({ restaurants, favourites }) {
  const ids = restaurants.map((r) => r.id).join(',');
  useEffect(() => { if (ids) reportSponsored('view', ids.split(',').map(Number)); }, [ids]);
  return (
    <Shelf title="Sponsored" className="picks">
      {restaurants.map((r) => <RestaurantCard key={r.id} r={r} favourites={favourites} onOpen={() => reportSponsored('tap', [r.id])} />)}
    </Shelf>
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
  const showDishes = Boolean(q) && params.get('show') === 'dishes';
  const places = usePlace();
  const favourites = useFavourites();
  const hidden = useHiddenRestaurants().ids;
  const onlyFavourites = params.has('favourites') && favourites.ids !== null;
  const filtered = [...params.keys()].some((key) => key !== 'view');
  // '', 'veg=1' or 'veg=egg'.
  const vegMode = useVegQuery();

  useEffect(() => {
    let stale = false;
    setError('');
    api(`/restaurants?q=${encodeURIComponent(q)}${vegMode ? `&${vegMode}` : ''}`)
      .then((list) => { if (!stale) setRestaurants(list); })
      .catch((err) => { if (!stale) setError(err.message); });
    return () => { stale = true; };
  }, [q, vegMode]);

  const cuisinesOf = (r) => r.cuisines.split(',').map((name) => name.trim());
  // Keep the chosen cuisine listed even when the search has no results for it.
  const here = (restaurants ?? []).filter((r) => r.city === places.city);
  const cuisines = [...new Set([...here.flatMap(cuisinesOf), cuisine])].filter(Boolean).sort();
  const shown = (restaurants ?? [])
    // Hidden restaurants stay out of the lists, but still show when searched for.
    .filter((r) => r.city === places.city && (q || !hidden?.has(r.id)) && (!cuisine || cuisinesOf(r).includes(cuisine)) && (!veg || r.pure_veg) && (!open || r.is_open) && (!onlyFavourites || favourites.ids.has(r.id)))
    .map((r) => { const km = distanceKm(places.place, r); return { ...r, km, eta_minutes: etaAt(r, km) }; })
    .sort(Object.hasOwn(sorts, sort) ? sorts[sort] : () => 0);
  const topRated = shown.filter((r) => r.is_open && r.rating >= 4).sort(sorts.rating).slice(0, 8);
  // Paid placement: always labelled on the card, and open ones only, so the top of the page is somewhere you can order.
  const sponsored = shown.filter((r) => r.sponsored && r.is_open);

  return (
    <>
      <Heading>{t('What are you hungry for?')}</Heading>
      <PlaceSelect place={places} />
      <PauseNotice city={places.city} />
      <div className="search-row">
        <SearchBox q={q} veg={vegMode} onSearch={(value) => setFilter('q', value)} />
        <VegModeSwitch />
      </div>
      <div className="filters" role="group" aria-label="Filters">
        <select aria-label="Cuisine" value={cuisine} onChange={(e) => setFilter('cuisine', e.target.value)}>
          <option value="">{t('All cuisines')}</option>
          {cuisines.map((name) => <option key={name}>{name}</option>)}
        </select>
        <select aria-label={t('Sort by')} value={sort} onChange={(e) => setFilter('sort', e.target.value)}>
          <option value="">{t('Recommended')}</option>
          <option value="nearest" disabled={!places.place}>{t('Nearest first')}</option>
          <option value="rating">{t('Highest rated')}</option>
          <option value="fastest">{t('Fastest delivery')}</option>
          <option value="cheapest">{t('Lowest cost')}</option>
        </select>
        <button className="chip" aria-pressed={veg} onClick={() => setFilter('veg', veg ? '' : '1')}>{t('Pure veg')}</button>
        <button className="chip" aria-pressed={open} onClick={() => setFilter('open', open ? '' : '1')}>{t('Open now')}</button>
        {favourites.ids && <button className="chip" aria-pressed={onlyFavourites} onClick={() => setFilter('favourites', onlyFavourites ? '' : '1')}>{t('Favourites')}</button>}
        {filtered && <button className="link" onClick={() => clearFilters(showMap)}>{t('Clear all')}</button>}
      </div>

      {!filtered && !showMap && (
        <>
          <QuickRate />
          <FavouriteDishes />
          <SponsoredShelf restaurants={sponsored} favourites={favourites} />
          <HomeShelves hidden={hidden} />
          {restaurants && <PickShelves restaurants={shown} favourites={favourites} near={Boolean(places.place)} />}
          {restaurants && <CollectionsShelf restaurants={here} />}
          <Shelf title="Top rated" className="top-rated">{topRated.map((r) => <RestaurantCard key={r.id} r={r} favourites={favourites} />)}</Shelf>
        </>
      )}

      {q && (
        <div className="filters show-tabs" role="group" aria-label="Show">
          <button className="chip" aria-pressed={!showDishes} onClick={() => setFilter('show', '')}>{t('Restaurants')}</button>
          <button className="chip" aria-pressed={showDishes} onClick={() => setFilter('show', 'dishes')}>{t('Dishes')}</button>
        </div>
      )}
      {showDishes && <DishResults q={q} veg={vegMode} params={params} setFilter={setFilter} city={places.city} />}
      {!showDishes && error && <p className="error" role="alert">{error}</p>}
      {!showDishes && !error && !restaurants && <p role="status">{t('Loading restaurants…')}</p>}
      {!showDishes && !error && restaurants && (
        <>
          <div className="title-row results">
          <h2 role="status">
            {shown.length === 0 ? t('No restaurants found') : t(shown.length === 1 ? '{n} restaurant in {city}' : '{n} restaurants in {city}', { n: shown.length, city: cityName(places.city) })}
          </h2>
          <button className="button secondary" onClick={() => setFilter('view', showMap ? '' : 'map')}>
            {showMap ? <><List size={17} aria-hidden /> {t('Show list')}</> : <><MapIcon size={17} aria-hidden /> {t('Show map')}</>}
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
