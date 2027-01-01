import { EyeOff, Heart } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';
import { useAuth } from './auth.jsx';
import { useLiveReload } from './live.jsx';

/** The customer's favourite restaurants. `ids` is null for everyone else and until loaded. */
export function useFavourites() {
  const { user } = useAuth();
  const [ids, setIds] = useState(null);
  const isCustomer = user?.role === 'customer';

  useEffect(() => {
    setIds(null);
    if (!isCustomer) return;
    let stale = false;
    // Hearts are an extra, so the page works without them if this fails.
    api('/favourites').then((list) => { if (!stale) setIds(new Set(list)); }).catch(() => {});
    return () => { stale = true; };
  }, [isCustomer, user?.id]);

  async function toggle(id) {
    const set = (on) => setIds((current) => { const next = new Set(current); if (on) next.add(id); else next.delete(id); return next; });
    const wasOn = ids.has(id);
    set(!wasOn);
    try { await api(`/favourites/${id}`, { method: wasOn ? 'DELETE' : 'PUT' }); } catch { set(wasOn); }
  }
  return { ids, toggle };
}

export function FavouriteButton({ favourites: { ids, toggle }, restaurant: r }) {
  if (!ids) return null;
  return (
    <button className="favourite" aria-pressed={ids.has(r.id)} aria-label={`${r.name} is a favourite`} title={ids.has(r.id) ? 'Remove from favourites' : 'Add to favourites'} onClick={() => toggle(r.id)}>
      <Heart size={20} aria-hidden />
    </button>
  );
}

/** The customer's favourite dishes, as dish cards. `ids` is null for everyone else and until loaded. */
export function useFavouriteDishes() {
  const { user } = useAuth();
  const [dishes, setDishes] = useState(null);
  const [error, setError] = useState('');
  const isCustomer = user?.role === 'customer';
  const load = useCallback(() => api('/favourites/dishes').then(setDishes).catch(() => {}), []);

  useEffect(() => {
    setDishes(null);
    if (isCustomer) load();
  }, [isCustomer, user?.id, load]);
  // A price cut on a saved dish comes as a note, so the shelf shows the new price.
  useLiveReload(() => { if (isCustomer) load(); });

  async function toggle(id) {
    setError('');
    try { await api(`/favourites/dishes/${id}`, { method: dishes.some((d) => d.id === id) ? 'DELETE' : 'PUT' }); } catch (err) { setError(err.message); }
    await load();
  }
  return { dishes, ids: dishes && new Set(dishes.map((d) => d.id)), error, toggle };
}

/** Sold-out dishes the customer asked to hear about. `ids` is null for everyone else and until loaded. */
export function useDishAlerts() {
  const { user } = useAuth();
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const isCustomer = user?.role === 'customer';
  const load = useCallback(() => api('/favourites/alerts').then(setList).catch(() => {}), []);
  useEffect(() => {
    setList(null);
    if (isCustomer) load();
  }, [isCustomer, user?.id, load]);
  useLiveReload(() => { if (isCustomer) load(); });

  async function toggle(id) {
    setError('');
    try { await api(`/favourites/alerts/${id}`, { method: list.includes(id) ? 'DELETE' : 'PUT' }); } catch (err) { setError(err.message); }
    await load();
  }
  return { ids: list && new Set(list), error, toggle };
}

/** The heart on a dish, for customers. */
export function DishHeart({ favourites: { ids, toggle }, dish }) {
  if (!ids) return null;
  const on = ids.has(dish.id);
  return (
    <button className="favourite dish-heart" aria-pressed={on} aria-label={`${dish.name} is a favourite dish`} title={on ? 'Remove from favourite dishes' : 'Add to favourite dishes'} onClick={() => toggle(dish.id)}>
      <Heart size={16} aria-hidden />
    </button>
  );
}

/** Restaurants the customer hid from their home page. `ids` is null for everyone else and until loaded. */
export function useHiddenRestaurants() {
  const { user } = useAuth();
  const [list, setList] = useState(null);
  const isCustomer = user?.role === 'customer';
  const load = useCallback(() => api('/favourites/hidden').then(setList).catch(() => {}), []);
  useEffect(() => { setList(null); if (isCustomer) load(); }, [isCustomer, user?.id, load]);
  const change = (id, hide) => api(`/favourites/hidden/${id}`, { method: hide ? 'PUT' : 'DELETE' }).then(load);
  return { list, ids: list && new Set(list.map((r) => r.id)), hide: (id) => change(id, true), show: (id) => change(id, false) };
}

/** On a restaurant page: hide it from the home page, or show it again. */
export function HideRestaurant({ hidden: { ids, hide, show }, restaurant: r }) {
  if (!ids) return null;
  return ids.has(r.id)
    ? <p className="hidden-note"><EyeOff size={16} aria-hidden /> You hid {r.name} from your home page. <button className="link" onClick={() => show(r.id)}>Show it again</button></p>
    : <button className="link hide-link" onClick={() => hide(r.id)}>Not for me? Hide from my home page</button>;
}

/** In Account: the hidden restaurants, each with a way back. */
export function HiddenRestaurants() {
  const hidden = useHiddenRestaurants();
  if (!hidden.list?.length) return null;
  return (
    <section className="saved hidden-restaurants">
      <h2>Hidden restaurants</h2>
      <p>These don't show on your home page. They still come up when you search for them.</p>
      <ul className="lines">
        {hidden.list.map((r) => (
          <li key={r.id}><span className="grow"><strong>{r.name}</strong>, {r.area}</span><button className="link" onClick={() => hidden.show(r.id)}>Show again</button></li>
        ))}
      </ul>
    </section>
  );
}
