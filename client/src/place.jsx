import { MapPin } from 'lucide-react';
import { createContext, use, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from './api.js';
import { useAuth } from './auth.jsx';
import { CITIES, cityOf, currentPosition, hasPin } from './geo.js';
import { useAction } from './hooks.js';
import { translate as t } from './lang.jsx';

const PlaceContext = createContext(null);
const CITY_KEY = 'tomato-city';

/** Remembers where distances are measured from. Never stored, and forgotten when the account changes. */
export function PlaceProvider({ children }) {
  const { user } = useAuth();
  const [choice, setChoice] = useState({});
  const [city, setCity] = useState(() => { try { return localStorage.getItem(CITY_KEY); } catch { return null; } });
  const current = choice.userId === user?.id ? choice : {};
  const chooseCity = (slug) => { setCity(slug); try { localStorage.setItem(CITY_KEY, slug); } catch { /* remembered until the page closes */ } };
  return <PlaceContext value={{ ...current, choose: (next) => setChoice({ ...next, userId: user?.id }), chosenCity: city, chooseCity }}>{children}</PlaceContext>;
}

/** The place to measure distances from: the chosen one, or else the first saved address with a pin. */
export function usePlace() {
  const { user } = useAuth();
  const { here, addressId, choose, chosenCity, chooseCity } = use(PlaceContext);
  const [addresses, setAddresses] = useState([]);
  const isCustomer = user?.role === 'customer';

  useEffect(() => {
    setAddresses([]);
    if (!isCustomer) return;
    let stale = false;
    // Distances are an extra, so the page works without them if this fails.
    api('/addresses').then((list) => { if (!stale) setAddresses(list); }).catch(() => {});
    return () => { stale = true; };
  }, [isCustomer, user?.id]);

  const pinned = addresses.filter(hasPin);
  const address = here ? null : pinned.find((a) => a.id === addressId) ?? pinned[0];
  const place = here ? { ...here, label: 'You are here' } : address ?? null;
  // The place's city when there is one; otherwise the city chosen on the home page.
  const city = cityOf(place) ?? (CITIES.some((c) => c.slug === chosenCity) ? chosenCity : CITIES[0].slug);
  return { place, isHere: Boolean(here), address, addresses, pinned, chosenId: addressId, choose, city, chooseCity };
}

export function PlaceSelect({ place: { place, isHere, address, addresses, pinned, choose, city, chooseCity } }) {
  const { busy, error, run } = useAction();
  const change = (value) => run(async () => choose(value === 'here' ? { here: await currentPosition() } : { addressId: Number(value) }));
  return (
    <div className="place">
      <label>
        <MapPin size={18} aria-hidden /> <span>{t('Deliver to')}</span>
        <select value={isHere ? 'here' : address?.id ?? ''} disabled={busy} onChange={(e) => change(e.target.value)}>
          {!isHere && !address && <option value="" disabled>{t('Choose a location')}</option>}
          {pinned.map((a) => <option key={a.id} value={a.id}>{a.label}, {a.line}</option>)}
          <option value="here">{t('My current location')}</option>
        </select>
      </label>
      {!place && (
        <label>
          <span>{t('City')}</span>
          <select value={city} onChange={(e) => chooseCity(e.target.value)}>{CITIES.map((c) => <option key={c.slug} value={c.slug}>{t(c.name)}</option>)}</select>
        </label>
      )}
      {busy && <span role="status">{t('Finding you…')}</span>}
      {addresses.length > 0 && !pinned.length && !isHere && <Link to="/account">Put your address on the map to see distances</Link>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
