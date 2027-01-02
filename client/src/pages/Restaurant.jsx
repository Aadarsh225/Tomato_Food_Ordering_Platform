import { ArrowLeft, BadgePercent, Bell, BellOff, Clock, Leaf, MapPin, Search, ShieldCheck, TriangleAlert } from 'lucide-react';
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { DishBadges, DishNote, HYGIENE_LABELS, allergensIn, QuantityControl, StampCard, VegMark, clock, closedText, hoursText, servedText } from '../Bits.jsx';
import { lineKey, useCart } from '../cart.jsx';
import { BookTable } from './Dining.jsx';
import { GroupNote, StartGroup } from './Group.jsx';
import { useAuth } from '../auth.jsx';
import { DishHeart, FavouriteButton, HideRestaurant, useDishAlerts, useFavouriteDishes, useFavourites, useHiddenRestaurants } from '../Favourites.jsx';
import { cityName, distanceKm, etaAt, formatKm, hasPin } from '../geo.js';
import Heading from '../Heading.jsx';
import { usePlace } from '../place.jsx';
import { Rating, Review } from '../Ratings.jsx';
import RestaurantCard from '../RestaurantCard.jsx';
import { VegModeSwitch, passesVegMode, useEggOk, useVegMode } from '../VegMode.jsx';
import { translate as t } from '../lang.jsx';
import { rememberViewed } from '../recent.js';

const CityMap = lazy(() => import('../CityMap.jsx'));
const TABS = { overview: 'Overview', menu: 'Menu', reviews: 'Reviews', photos: 'Photos' };
/** "Ordered 25+ times" for a dish ordered at least 10 times in the last 30 days. */
const orderedText = (n) => { const step = [500, 100, 50, 25, 10].find((s) => n >= s); return step && `Ordered ${step}+ times in the last 30 days`; };

/** Asks for a size, how spicy and add-ons before a dish goes into the cart. */
function ChooseDish({ item, onAdd, onClose }) {
  const dialog = useRef(null);
  const [size, setSize] = useState(item.sizes[0] ?? null);
  const [addons, setAddons] = useState([]);
  const [spice, setSpice] = useState(item.spice_levels ? 'Medium' : null);
  useEffect(() => { dialog.current.showModal(); }, []);
  const toggle = (addon) => setAddons(addons.includes(addon) ? addons.filter((a) => a !== addon) : [...addons, addon]);
  const price = (size?.price ?? item.price) + addons.reduce((sum, a) => sum + a.price, 0);
  const submit = (event) => {
    event.preventDefault();
    onAdd({ ...item, price, size: size?.name ?? null, addons: addons.map((a) => a.name), spice });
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
        {item.spice_levels && (
          <fieldset>
            <legend>How spicy?</legend>
            {['Mild', 'Medium', 'Hot'].map((s) => <label key={s}><input type="radio" name="spice" checked={s === spice} onChange={() => setSpice(s)} /><span className="grow">{s}</span></label>)}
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

/** A dish with its Add button. `from` shows which restaurant it is from, as in dish search. */
export function MenuItem({ item, restaurant, from, favouriteDishes, alerts }) {
  const { cart, add, quantityOf } = useCart();
  const [choosing, setChoosing] = useState(false);
  const key = lineKey({ id: item.id });
  const hasChoices = item.sizes.length > 0 || item.addons.length > 0 || item.spice_levels;
  const inCart = cart.items.reduce((sum, line) => sum + (line.id === item.id ? line.quantity : 0), 0);
  // Outside its hours, a restaurant still takes orders booked for later.
  // stock_left is null when the dish has no daily limit.
  const gone = item.stock_left !== null && item.stock_left <= 0;
  const canOrder = restaurant.taking_orders && item.is_available && item.served_now && !gone;
  const avoid = allergensIn(item.tags, useAuth().user?.allergies);
  return (
    <li className={item.is_available && !gone ? 'dish' : 'dish soldout'}>
      <div>
        <p className="tags">
          <VegMark isVeg={item.is_veg} isEgg={item.is_egg} />
          {item.is_bestseller && <span className="bestseller">Bestseller</span>}
          {restaurant.deal?.dish_id === item.id && <span className="free-tag">Free above ₹{restaurant.deal.min}</span>}
          <DishBadges tags={item.tags} />
        </p>
        <div className="dish-name"><h3>{item.name}</h3>{favouriteDishes && <DishHeart favourites={favouriteDishes} dish={item} />}</div>
        {from}
        <p className="price">{item.sizes.length > 0 && 'From '}₹{item.price}{item.combo_of && <> <s>₹{item.combo_worth}</s> <span className="saving">{t('Save ₹{n}', { n: item.combo_worth - item.price })}</span></>}</p>
        {item.combo_of && <p className="combo-parts">{item.combo_parts}</p>}
        {item.rating !== null && <p><Rating value={item.rating} count={item.rating_count} /></p>}
        {orderedText(item.ordered_recently) && <p className="ordered">{orderedText(item.ordered_recently)}</p>}
        <p>{item.description}</p>
        <DishNote tags={item.tags} calories={item.calories} />
        {item.customer_photos?.length > 0 && (
          <details className="dish-photos">
            <summary>{t('Customer photos ({n})', { n: item.customer_photos.length })}</summary>
            <ul>{item.customer_photos.map((src, i) => <li key={src}><a href={src} target="_blank" rel="noreferrer"><img src={src} alt={`${item.name}, customer photo ${i + 1}`} width="72" height="72" loading="lazy" /></a></li>)}</ul>
          </details>
        )}
        {avoid.length > 0 && <p className="allergy-warning"><TriangleAlert size={16} aria-hidden /> {t('Contains {list}, which you are allergic to', { list: avoid.map((a) => t(a)).join(', ') })}</p>}
        {!item.is_available && <strong>{item.back_at ? t('Sold out, back at {time}', { time: clock(item.back_at) }) : 'Sold out'}</strong>}
        {!item.is_available && alerts?.ids && (
          <p><button className="link dish-alert" aria-pressed={alerts.ids.has(item.id)} onClick={() => alerts.toggle(item.id)}>
            {alerts.ids.has(item.id) ? t('We will tell you when it is back. Cancel') : t('Tell me when it is back')}
          </button></p>
        )}
        {item.is_available && gone && <strong>{t('Sold out for today')}</strong>}
        {canOrder && item.stock_left <= 5 && item.stock_left !== null && <p className="ordered">{t('Only {n} left today', { n: item.stock_left })}</p>}
        {item.is_available && item.served_from !== item.served_until && <p className={item.served_now ? 'ordered' : ''}>{item.served_now ? servedText(item) : <strong>{servedText(item)}</strong>}</p>}
        {canOrder && hasChoices && (
          <>
            <button className="button secondary" aria-label={t('Add {name}', { name: item.name })} onClick={() => setChoosing(true)}>{t('Add')}</button>
            {inCart > 0 && <span className="in-cart">{inCart} in cart</span>}
          </>
        )}
        {choosing && <ChooseDish item={item} onAdd={(choice) => add(restaurant, choice)} onClose={() => setChoosing(false)} />}
        {canOrder && !hasChoices && (quantityOf(key) > 0
          ? <QuantityControl lineKey={key} name={item.name} />
          : <button className="button secondary" aria-label={t('Add {name}', { name: item.name })} onClick={() => add(restaurant, item.combo_of ? { ...item, name: `${item.name} (${item.combo_parts})` } : item)}>{t('Add')}</button>)}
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

/** What the restaurant is like, where it is, and others like it. */
function Overview({ r, place, favourites }) {
  const popular = r.menu.filter((m) => m.is_available).sort((a, b) => b.ordered_recently - a.ordered_recently || b.is_bestseller - a.is_bestseller).slice(0, 4);
  return (
    <div className="overview">
      <section>
        <h2>{t('About')}</h2>
        <dl className="details">
          <dt>{t('Cuisines')}</dt><dd>{r.cuisines}</dd>
          <dt>{t('Average cost')}</dt><dd>₹{r.cost_for_two} for two people</dd>
          {r.min_order && <><dt>Minimum order</dt><dd>₹{r.min_order} for delivery, none if you pick it up</dd></>}
          <dt>{t('Hours')}</dt><dd>{hoursText(r)}</dd>
          <dt>{t('Food')}</dt><dd>{r.pure_veg ? 'Pure veg' : 'Veg and non-veg'}</dd>
          {r.hygiene_rating && <><dt>Hygiene</dt><dd>{HYGIENE_LABELS[r.hygiene_rating]}, inspected on {new Date(r.hygiene_checked_on).toLocaleDateString('en-IN', { dateStyle: 'medium' })}</dd></>}
          {r.fssai_licence && <><dt>Food licence</dt><dd>FSSAI {r.fssai_licence}</dd></>}
        </dl>
        {popular.length > 0 && <><h2>{t('Popular dishes')}</h2><p>{popular.map((m) => m.name).join(', ')}</p></>}
      </section>
      {r.faqs?.length > 0 && (
        <section className="faqs">
          <h2>{t('Good to know')}</h2>
          {r.faqs.map((f) => <details key={f.q}><summary>{f.q}</summary><p>{f.a}</p></details>)}
        </section>
      )}
      {hasPin(r) && (
        <section>
          <h2>{t('Location')}</h2>
          <p>{r.area}, {cityName(r.city)}{distanceKm(place, r) !== null && `, ${formatKm(distanceKm(place, r))} away`}</p>
          <Suspense fallback={<div className="map-frame"><p className="map" role="status">Loading map…</p></div>}>
            <CityMap restaurants={[r]} home={place} selectedId={r.id} onSelect={() => {}} />
          </Suspense>
          <p><a href={`https://www.google.com/maps/dir/?api=1&destination=${r.lat},${r.lng}`} target="_blank" rel="noreferrer">Get directions</a> <small>(opens Google Maps)</small></p>
        </section>
      )}
      {r.similar.length > 0 && (
        <section className="similar">
          <h2>You may also like</h2>
          <ul className="grid">{r.similar.map((s) => <RestaurantCard key={s.id} r={{ ...s, km: distanceKm(place, s) }} favourites={favourites} />)}</ul>
        </section>
      )}
    </div>
  );
}

/** A closed restaurant: ask to be told once, when it takes orders again. */
function OpenAlert({ restaurant: r }) {
  const { user } = useAuth();
  const [on, setOn] = useState(Boolean(r.open_alert));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!user) return <p className="open-alert"><Link to="/login">{t('Log in')}</Link> {t('to be told when it opens.')}</p>;
  if (user.role !== 'customer') return null;
  const toggle = async () => {
    setBusy(true);
    setError('');
    try {
      await api(`/restaurants/${r.id}/open-alert`, { method: on ? 'DELETE' : 'POST' });
      setOn(!on);
    } catch (err) { setError(err.message); }
    setBusy(false);
  };
  return (
    <div className="open-alert">
      {on && <p role="status"><Bell size={16} aria-hidden /> {t('We will tell you when {name} opens.', { name: r.name })}</p>}
      <button className={on ? 'link' : 'button secondary'} disabled={busy} onClick={toggle}>
        {on ? <><BellOff size={16} aria-hidden /> {t('Cancel')}</> : <><Bell size={16} aria-hidden /> {t('Tell me when it opens')}</>}
      </button>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}

export default function Restaurant() {
  const { id } = useParams();
  const { user } = useAuth();
  const [restaurant, setRestaurant] = useState(null);
  const [error, setError] = useState('');
  const [vegOnly] = useVegMode();
  const [eggOk] = useEggOk();
  const [search, setSearch] = useState('');
  const { cart, count } = useCart();
  const { place } = usePlace();
  const favourites = useFavourites();
  const hidden = useHiddenRestaurants();
  const favouriteDishes = useFavouriteDishes();
  const alerts = useDishAlerts();
  const [params] = useSearchParams();
  const tab = Object.hasOwn(TABS, params.get('tab')) ? params.get('tab') : 'menu';

  useEffect(() => {
    let stale = false;
    setRestaurant(null);
    setSearch('');
    setError('');
    api(`/restaurants/${encodeURIComponent(id)}`)
      .then((data) => { if (!stale) { setRestaurant(data); rememberViewed(data.id); } })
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
  const dishes = r.menu.filter((item) => passesVegMode(item, vegOnly, eggOk) && matches(item));
  // Today's special comes first, and stays in its own section too.
  const special = !words.length && dishes.find((item) => item.id === r.special_id);
  const categories = [...(special ? [{ name: t("Today's special"), items: [special] }] : []), ...[...Map.groupBy(dishes, (item) => item.category)].map(([name, items]) => ({ name, items }))];

  return (
    <>
      {back}
      <section className="restaurant-head">
        <div>
          <div className="name-row"><Heading>{r.name}</Heading><FavouriteButton favourites={favourites} restaurant={r} /></div>
          <p>{r.cuisines}</p>
          <p className="meta">
            <Rating value={r.rating} count={r.rating_count} />
            <span><Clock size={15} aria-hidden /> {t('{n} min', { n: etaAt(r, km) })}</span>
            <span><MapPin size={15} aria-hidden /> {r.area}{km !== null && `, ${formatKm(km)} away`}</span>
            <span>{t('₹{n} for two', { n: r.cost_for_two })}</span>
            {r.opens_at !== r.closes_at && <span>{hoursText(r)}</span>}
            {r.pure_veg && <span className="veg"><Leaf size={15} aria-hidden /> {t('Pure veg')}</span>}
            {r.hygiene_rating && <span><ShieldCheck size={15} aria-hidden /> Hygiene: {HYGIENE_LABELS[r.hygiene_rating]}</span>}
          </p>
          {r.deal && <p className="offer-line deal-line"><BadgePercent size={18} aria-hidden /><span><strong>{r.deal.text}</strong>, taken off at checkout, no code needed</span></p>}
          {r.stamps && <StampCard stamps={r.stamps} />}
          {r.offer && <p className="offer-line">{r.offer.description}. Use code <strong>{r.offer.code}</strong></p>}
          {km > r.delivery_km && <p className="closed-note">Too far to deliver to your address. {r.name} delivers up to {r.delivery_km} km.</p>}
          {!r.is_open && <p className="closed-note">{closedText(r)}. {r.taking_orders ? 'You can order now and book a delivery for later.' : 'You can still look through the menu.'}</p>}
          {!r.is_open && <OpenAlert restaurant={r} />}
          <HideRestaurant hidden={hidden} restaurant={r} />
        </div>
        <img src={r.image} alt="" width="640" height="480" />
      </section>
      <GroupNote restaurantId={r.id} />
      <BookTable restaurant={r} />
      {user?.role === 'customer' && r.taking_orders && <StartGroup restaurant={r} />}

      <nav className="admin-nav tabs" aria-label="Restaurant">
        {Object.entries(TABS).map(([key, label]) => (
          <Link key={key} to={key === 'menu' ? '?' : `?tab=${key}`} replace aria-current={tab === key ? 'page' : undefined}>
            {t(label)}{key === 'reviews' && r.rating_count > 0 && ` (${r.rating_count})`}{key === 'photos' && r.photos.length > 0 && ` (${r.photos.length})`}
          </Link>
        ))}
      </nav>
      {tab === 'overview' && <Overview r={r} place={place} favourites={favourites} />}
      {tab === 'photos' && (r.photos.length
        ? <ul className="photo-grid">{r.photos.map((src, i) => <li key={i}><a href={src} target="_blank" rel="noreferrer"><img src={src} alt={`Customer photo ${i + 1}, opens full size`} width="300" height="300" loading="lazy" /></a></li>)}</ul>
        : <p>No photos yet. Customers can add them when they rate an order.</p>)}
      {tab === 'reviews' && (r.reviews.length
        ? <section className="menu"><ul>{r.reviews.map((v) => <Review key={v.id} review={v} from={r.name} />)}</ul></section>
        : <p>{r.rating_count ? 'Customers have rated this restaurant without writing a review.' : 'No reviews yet.'}</p>)}
      {tab === 'menu' && <>
      {r.menu.length > 0 && (
        <div className="filters menu-tools">
          <label className="search">
            <Search size={18} aria-hidden />
            <span className="sr-only">{t('Search this menu')}</span>
            <input type="search" value={search} maxLength={80} placeholder={t('Search this menu')} onChange={(e) => setSearch(e.target.value)} />
          </label>
          {!r.pure_veg && <VegModeSwitch />}
        </div>
      )}
      <MenuSections categories={categories} />
      {favouriteDishes.error && <p className="error" role="alert">{favouriteDishes.error}</p>}
      {alerts.error && <p className="error" role="alert">{alerts.error}</p>}
      <p className={words.length && dishes.length ? 'sr-only' : ''} role="status">
        {!r.menu.length ? 'This restaurant has not added its menu yet.'
          : words.length ? (dishes.length ? `${dishes.length} ${dishes.length === 1 ? 'dish' : 'dishes'} found` : `No ${vegOnly ? 'veg ' : ''}dishes match “${search.trim()}”.`)
            : !dishes.length && 'This restaurant has no veg dishes.'}
      </p>
      {categories.map(({ name, items }, index) => (
        <section className={special && index === 0 ? 'menu special' : 'menu'} key={name}>
          <h2 id={`section-${index}`} tabIndex={-1}>{name}</h2>
          <ul>{items.map((item) => <MenuItem key={item.id} item={item} restaurant={r} favouriteDishes={favouriteDishes} alerts={alerts} />)}</ul>
        </section>
      ))}
      </>}
      {count > 0 && cart.restaurantId === r.id && (
        <Link className="button cart-bar" to="/cart">View cart ({count} {count === 1 ? 'item' : 'items'})</Link>
      )}
    </>
  );
}
