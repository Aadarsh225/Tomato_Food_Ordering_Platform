import { MapPin } from 'lucide-react';
import { createContext, use, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from './api.js';
import { useAuth } from './auth.jsx';
import { currentPosition, hasPin } from './geo.js';
import { useAction } from './hooks.js';

const PlaceContext = createContext(null);

/** Remembers where distances are measured from. Never stored, and forgotten when the account changes. */
export function PlaceProvider({ children }) {
  const { user } = useAuth();
  const [choice, setChoice] = useState({});
  const current = choice.userId === user?.id ? choice : {};
  return <PlaceContext value={{ ...current, choose: (next) => setChoice({ ...next, userId: user?.id }) }}>{children}</PlaceContext>;
}

/** The place to measure distances from: the chosen one, or else the first saved address with a pin. */
export function usePlace() {
  const { user } = useAuth();
  const { here, addressId, choose } = use(PlaceContext);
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
  return { place, isHere: Boolean(here), address, addresses, pinned, chosenId: addressId, choose };
}

export function PlaceSelect({ place: { isHere, address, addresses, pinned, choose } }) {
  const { busy, error, run } = useAction();
  const change = (value) => run(async () => choose(value === 'here' ? { here: await currentPosition() } : { addressId: Number(value) }));
  return (
    <div className="place">
      <label>
        <MapPin size={18} aria-hidden /> <span>Deliver to</span>
        <select value={isHere ? 'here' : address?.id ?? ''} disabled={busy} onChange={(e) => change(e.target.value)}>
          {!isHere && !address && <option value="" disabled>Choose a location</option>}
          {pinned.map((a) => <option key={a.id} value={a.id}>{a.label}, {a.line}</option>)}
          <option value="here">My current location</option>
        </select>
      </label>
      {busy && <span role="status">Finding you…</span>}
      {addresses.length > 0 && !pinned.length && !isHere && <Link to="/account">Put your address on the map to see distances</Link>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
