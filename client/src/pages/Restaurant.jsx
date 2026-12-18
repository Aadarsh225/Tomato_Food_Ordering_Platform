import { ArrowLeft, Clock, Leaf, MapPin, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { QuantityControl, VegMark, closedText, hoursText } from '../Bits.jsx';
import { lineKey, useCart } from '../cart.jsx';
import { BookTable } from './Dining.jsx';
import { FavouriteButton, useFavourites } from '../Favourites.jsx';
import { distanceKm, formatKm } from '../geo.js';
import Heading from '../Heading.jsx';
import { usePlace } from '../place.jsx';
import { Rating, Review } from '../Ratings.jsx';
import { VegModeSwitch, useVegMode } from '../VegMode.jsx';

/** Asks for a size and add-ons before a dish goes into the cart. */
function ChooseDish({ item, onAdd, onClose }) {
  const dialog = useRef(null);
  const [size, setSize] = useState(item.sizes[0] ?? null);
  const [addons, setAddons] = useState([]);
  useEffect(() => { dialog.current.showModal(); }, []);
  const toggle = (addon) => setAddons(addons.includes(addon) ? addons.filter((a) => a !== addon) : [...addons, addon]);
  const price = (size?.price ?? item.price) + addons.reduce((sum, a) => sum + a.price, 0);
  const submit = (event) => {
    event.preventDefault();
    onAdd({ ...item, price, size: size?.name ?? null, addons: addons.map((a) => a.name) });
    onClose();
  };
  return (
    <dialog ref={dialog} className="choose" aria-labelledby="choose-title" onClose={onClose}>
      <form onSubmit={submit}>
        <h2 id="choose-title">{item.name}</h2>
        {item.sizes.length > 0 && (
          <fieldset>
            <legend>Size</legend>
            {item.sizes.map((s) => <label key={s.name}><input type="radio" name="size" checked={s === size} onChange={() => setSize(s)} /><span className="grow">{s.name}</span>₹{s.price}</label>)}
          </fieldset>
        )}
        {item.addons.length > 0 && (
          <fieldset>
            <legend>Add-ons</legend>
            {item.addons.map((a) => <label key={a.name}><input type="checkbox" checked={addons.includes(a)} onChange={() => toggle(a)} /><span className="grow">{a.name}</span>{a.price ? `+₹${a.price}` : 'Free'}</label>)}
          </fieldset>
        )}
        <div className="row">
          <button type="button" className="link" onClick={() => dialog.current.close()}>Cancel</button>
          <button className="button">Add for ₹{price}</button>
        </div>
      </form>
    </dialog>
  );
}

function MenuItem({ item, restaurant }) {
  const { cart, add, quantityOf } = useCart();
  const [choosing, setChoosing] = useState(false);
  const key = lineKey({ id: item.id });
  const hasChoices = item.sizes.length > 0 || item.addons.length > 0;
  const inCart = cart.items.reduce((sum, line) => sum + (line.id === item.id ? line.quantity : 0), 0);
  // Outside its hours, a restaurant still takes orders booked for later.
  const canOrder = restaurant.taking_orders && item.is_available;
  return (
    <li className={item.is_available ? 'dish' : 'dish soldout'}>
      <div>
        <p className="tags">
          <VegMark isVeg={item.is_veg} />
          {item.is_bestseller && <span className="bestseller">Bestseller</span>}
        </p>
        <h3>{item.name}</h3>
        <p className="price">{item.sizes.length > 0 && 'From '}₹{item.price}</p>
        {item.rating !== null && <p><Rating value={item.rating} count={item.rating_count} /></p>}
        <p>{item.description}</p>
        {!item.is_available && <strong>Sold out</strong>}
        {canOrder && hasChoices && (
          <>
            <button className="button secondary" aria-label={`Add ${item.name}`} onClick={() => setChoosing(true)}>Add</button>
            {inCart > 0 && <span className="in-cart">{inCart} in cart</span>}
          </>
        )}
        {choosing && <ChooseDish item={item} onAdd={(choice) => add(restaurant, choice)} onClose={() => setChoosing(false)} />}
        {canOrder && !hasChoices && (quantityOf(key) > 0
          ? <QuantityControl lineKey={key} name={item.name} />
          : <button className="button secondary" aria-label={`Add ${item.name}`} onClick={() => add(restaurant, item)}>Add</button>)}
      </div>
      {item.image && <img src={item.image} alt="" width="640" height="480" loading="lazy" />}
    </li>
  );
}

/** Buttons that jump to each part of the menu. */
function MenuSections({ categories }) {
  const jump = (index) => {
    const heading = document.getElementById(`section-${index}`);
    heading.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    heading.focus({ preventScroll: true });
  };
  if (categories.length < 2) return null;
  return (
    <nav className="sections" aria-label="Menu sections">
      {categories.map(({ name, items }, index) => <button key={name} className="chip" onClick={() => jump(index)}>{name} ({items.length})</button>)}
    </nav>
  );
}

export default function Restaurant() {
  const { id } = useParams();
  const [restaurant, setRestaurant] = useState(null);
  const [error, setError] = useState('');
  const [vegOnly] = useVegMode();
  const [search, setSearch] = useState('');
  const { cart, count } = useCart();
  const { place } = usePlace();
  const favourites = useFavourites();

  useEffect(() => {
    let stale = false;
    setRestaurant(null);
    setSearch('');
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
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (item) => { const text = `${item.name} ${item.description} ${item.category}`.toLowerCase(); return words.every((word) => text.includes(word)); };
  const dishes = r.menu.filter((item) => (!vegOnly || item.is_veg) && matches(item));
  const categories = [...Map.groupBy(dishes, (item) => item.category)].map(([name, items]) => ({ name, items }));

  return (
    <>
      {back}
      <section className="restaurant-head">
        <div>
          <div className="name-row"><Heading>{r.name}</Heading><FavouriteButton favourites={favourites} restaurant={r} /></div>
          <p>{r.cuisines}</p>
          <p className="meta">
            <Rating value={r.rating} count={r.rating_count} />
            <span><Clock size={15} aria-hidden /> {r.eta_minutes} min</span>
            <span><MapPin size={15} aria-hidden /> {r.area}{km !== null && `, ${formatKm(km)} away`}</span>
            <span>₹{r.cost_for_two} for two</span>
            {r.opens_at !== r.closes_at && <span>{hoursText(r)}</span>}
            {r.pure_veg && <span className="veg"><Leaf size={15} aria-hidden /> Pure veg</span>}
          </p>
          {r.offer && <p className="offer-line">{r.offer.description}. Use code <strong>{r.offer.code}</strong></p>}
          {!r.is_open && <p className="closed-note">{closedText(r)}. {r.taking_orders ? 'You can order now and book a delivery for later.' : 'You can still look through the menu.'}</p>}
        </div>
        <img src={r.image} alt="" width="640" height="480" />
      </section>
      <BookTable restaurant={r} />

      {r.menu.length > 0 && (
        <div className="filters menu-tools">
          <label className="search">
            <Search size={18} aria-hidden />
            <span className="sr-only">Search this menu</span>
            <input type="search" value={search} maxLength={80} placeholder="Search this menu" onChange={(e) => setSearch(e.target.value)} />
          </label>
          {!r.pure_veg && <VegModeSwitch />}
        </div>
      )}
      <MenuSections categories={categories} />
      <p className={words.length && dishes.length ? 'sr-only' : ''} role="status">
        {!r.menu.length ? 'This restaurant has not added its menu yet.'
          : words.length ? (dishes.length ? `${dishes.length} ${dishes.length === 1 ? 'dish' : 'dishes'} found` : `No ${vegOnly ? 'veg ' : ''}dishes match “${search.trim()}”.`)
            : !dishes.length && 'This restaurant has no veg dishes.'}
      </p>
      {categories.map(({ name, items }, index) => (
        <section className="menu" key={name}>
          <h2 id={`section-${index}`} tabIndex={-1}>{name}</h2>
          <ul>{items.map((item) => <MenuItem key={item.id} item={item} restaurant={r} />)}</ul>
        </section>
      ))}
      {r.reviews.length > 0 && (
        <section className="menu">
          <h2>Reviews</h2>
          <ul>
            {r.reviews.map((v) => <Review key={v.id} review={v} from={r.name} />)}
          </ul>
        </section>
      )}
      {count > 0 && cart.restaurantId === r.id && (
        <Link className="button cart-bar" to="/cart">View cart ({count} {count === 1 ? 'item' : 'items'})</Link>
      )}
    </>
  );
}
