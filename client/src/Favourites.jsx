import { Heart } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from './api.js';
import { useAuth } from './auth.jsx';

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
