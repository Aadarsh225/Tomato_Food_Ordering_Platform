import { ArrowLeft, Clock, Leaf, MapPin } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { QuantityControl, VegMark } from '../Bits.jsx';
import { useCart } from '../cart.jsx';
import { distanceKm, formatKm } from '../geo.js';
import Heading from '../Heading.jsx';
import { usePlace } from '../place.jsx';
import { Rating, Stars } from '../Ratings.jsx';

function MenuItem({ item, restaurant }) {
  const { add, quantityOf } = useCart();
  const canOrder = restaurant.is_open && item.is_available;
  return (
    <li className={item.is_available ? 'dish' : 'dish soldout'}>
      <div>
        <p className="tags">
          <VegMark isVeg={item.is_veg} />
          {item.is_bestseller && <span className="bestseller">Bestseller</span>}
        </p>
        <h3>{item.name}</h3>
        <p className="price">₹{item.price}</p>
        <p>{item.description}</p>
        {!item.is_available && <strong>Sold out</strong>}
        {canOrder && (quantityOf(item.id) > 0
          ? <QuantityControl id={item.id} name={item.name} />
          : <button className="button secondary" aria-label={`Add ${item.name}`} onClick={() => add(restaurant, item)}>Add</button>)}
      </div>
      {item.image && <img src={item.image} alt="" width="640" height="480" loading="lazy" />}
    </li>
  );
}

export default function Restaurant() {
  const { id } = useParams();
  const [restaurant, setRestaurant] = useState(null);
  const [error, setError] = useState('');
  const [vegOnly, setVegOnly] = useState(false);
  const { cart, count } = useCart();
  const { place } = usePlace();

  useEffect(() => {
    let stale = false;
    setRestaurant(null);
    setError('');
    api(`/restaurants/${encodeURIComponent(id)}`)
      .then((data) => { if (!stale) setRestaurant(data); })
      .catch((err) => { if (!stale) setError(err.message); });
    return () => { stale = true; };
  }, [id]);

  const back = <Link className="back" to="/"><ArrowLeft size={17} aria-hidden /> All restaurants</Link>;
  if (error) return <>{back}<p className="error" role="alert">{error}</p></>;
  if (!restaurant) return <>{back}<p role="status">Loading menu…</p></>;

  const r = restaurant;
  const km = distanceKm(place, r);
  const dishes = r.menu.filter((item) => !vegOnly || item.is_veg);
  const categories = [...new Set(dishes.map((item) => item.category))];

  return (
    <>
      {back}
      <section className="restaurant-head">
        <div>
          <Heading>{r.name}</Heading>
          <p>{r.cuisines}</p>
          <p className="meta">
            <Rating value={r.rating} count={r.rating_count} />
            <span><Clock size={15} aria-hidden /> {r.eta_minutes} min</span>
            <span><MapPin size={15} aria-hidden /> {r.area}{km !== null && `, ${formatKm(km)} away`}</span>
            <span>₹{r.cost_for_two} for two</span>
            {r.pure_veg && <span className="veg"><Leaf size={15} aria-hidden /> Pure veg</span>}
          </p>
          {!r.is_open && <p className="closed-note">Closed now. You can still look through the menu.</p>}
        </div>
        <img src={r.image} alt="" width="640" height="480" />
      </section>

      {!r.pure_veg && r.menu.length > 0 && (
        <div className="filters">
          <button className="chip" aria-pressed={vegOnly} onClick={() => setVegOnly(!vegOnly)}>Veg dishes only</button>
        </div>
      )}
      {categories.length === 0 && <p>{vegOnly ? 'This restaurant has no veg dishes.' : 'This restaurant has not added its menu yet.'}</p>}
      {categories.map((category) => (
        <section className="menu" key={category}>
          <h2>{category}</h2>
          <ul>{dishes.filter((item) => item.category === category).map((item) => <MenuItem key={item.id} item={item} restaurant={r} />)}</ul>
        </section>
      ))}
      {r.reviews.length > 0 && (
        <section className="menu">
          <h2>Reviews</h2>
          <ul>
            {r.reviews.map((v) => (
              <li className="review" key={v.id}>
                <p><Stars value={v.rating} /> <strong>{v.customer}</strong>, {new Date(v.created_at).toLocaleDateString('en-IN', { dateStyle: 'medium' })}</p>
                <p>{v.comment}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
      {count > 0 && cart.restaurantId === r.id && (
        <Link className="button cart-bar" to="/cart">View cart ({count} {count === 1 ? 'item' : 'items'})</Link>
      )}
    </>
  );
}
