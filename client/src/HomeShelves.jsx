import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from './api.js';
import { useAuth } from './auth.jsx';
import { OrderAgain } from './pages/Orders.jsx';
import RescueShelf from './Rescue.jsx';
import { useVegQuery } from './VegMode.jsx';
import { translate as t } from './lang.jsx';

/** A titled row that scrolls sideways. Left out when it has nothing to show. */
export function Shelf({ title, className = '', children }) {
  if (!children?.length) return null;
  return (
    <section className="shelf">
      <h2>{t(title)}</h2>
      <ul className={className}>{children}</ul>
    </section>
  );
}

/** Extras for the home page, so one that fails to load is left out. */
function useExtra(path) {
  const [list, setList] = useState([]);
  useEffect(() => {
    setList([]);
    if (!path) return;
    let stale = false;
    api(path).then((data) => { if (!stale) setList(data); }).catch(() => {});
    return () => { stale = true; };
  }, [path]);
  return list;
}

/** Offers, kinds of food and past orders. Offers from restaurants in `hidden`, the ids the customer hid, are left out. */
export default function HomeShelves({ hidden }) {
  const { user } = useAuth();
  const banners = useExtra('/banners');
  const offers = useExtra('/orders/coupons');
  const veg = useVegQuery();
  const foods = useExtra(`/restaurants/foods${veg ? `?${veg}` : ''}`);
  const orders = useExtra(user?.role === 'customer' ? '/orders' : null);
  const latest = new Map();
  for (const o of orders) if (o.status === 'delivered' && !latest.has(o.restaurant_id)) latest.set(o.restaurant_id, o);

  return (
    <>
      {banners.length > 0 && (
        <section className="banners" aria-label="Featured">
          <ul>
            {banners.map((b) => (
              <li key={b.id}>
                <Link to={b.link}>
                  <img src={b.image} alt="" width="640" height="480" />
                  <span><strong>{b.title}</strong>{b.subtitle && <small>{b.subtitle}</small>}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {user?.role === 'customer' && <RescueShelf />}
      <Shelf title="Offers for you" className="promos">
        {offers.filter((o) => !hidden?.has(o.restaurant_id)).map((o) => (
          <li key={o.code} className={o.restaurant_id ? '' : 'everywhere'}>
            <div>
              <h3>{o.percent_off}% off</h3>
              <p>Up to ₹{o.max_discount}{o.min_order > 0 && `, on orders from ₹${o.min_order}`}</p>
              <p>{o.restaurant_id ? <Link to={`/restaurants/${o.restaurant_id}`}>{o.restaurant_name}</Link> : 'At every restaurant'}</p>
              <p>Use code <strong>{o.code}</strong></p>
            </div>
            {o.restaurant_image && <img src={o.restaurant_image} alt="" width="640" height="480" />}
          </li>
        ))}
      </Shelf>
      <Shelf title="What’s on your mind?" className="foods">
        {foods.map((f) => (
          <li key={f.name}><Link to={`/?q=${encodeURIComponent(f.name)}`}><img src={f.image} alt="" width="640" height="480" />{f.name}</Link></li>
        ))}
      </Shelf>
      <Shelf title="Order again" className="past">
        {[...latest.values()].slice(0, 6).map((o) => (
          <li key={o.id}>
            <img src={o.restaurant_image} alt="" width="640" height="480" />
            <div>
              <h3><Link to={`/restaurants/${o.restaurant_id}`}>{o.restaurant_name}</Link></h3>
              <p>{o.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</p>
              <OrderAgain order={o} />
            </div>
          </li>
        ))}
      </Shelf>
    </>
  );
}
