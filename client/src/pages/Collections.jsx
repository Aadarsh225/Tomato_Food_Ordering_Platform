import { ArrowLeft } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { useFavourites } from '../Favourites.jsx';
import { distanceKm } from '../geo.js';
import Heading from '../Heading.jsx';
import { Shelf } from '../HomeShelves.jsx';
import { useLoad } from '../hooks.js';
import { usePlace } from '../place.jsx';
import RestaurantCard from '../RestaurantCard.jsx';
import { useVegQuery } from '../VegMode.jsx';

const minutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
/** The same rule as open_at() in server/schema.sql. */
function isOpenAt(r, minute) {
  const [from, to] = [minutes(r.opens_at), minutes(r.closes_at)];
  return from === to || (from < to ? minute >= from && minute < to : minute >= from || minute < to);
}
const serves = (pattern) => (r) => pattern.test(r.cuisines);

// shortcut: fixed lists worked out from each restaurant's details; an admin screen for hand-picked lists would come later.
export const COLLECTIONS = [
  { slug: 'late-night', title: 'Late night', blurb: 'Still open at 11:30 pm', test: (r) => isOpenAt(r, 23 * 60 + 30) },
  { slug: 'top-rated', title: 'Loved by foodies', blurb: 'Rated 4 stars or more', test: (r) => r.rating >= 4 },
  { slug: 'pocket-friendly', title: 'Pocket friendly', blurb: '₹400 or less for two', test: (r) => r.cost_for_two <= 400 },
  { slug: 'pure-veg', title: 'Pure veg', blurb: 'Kitchens that cook only veg', test: (r) => r.pure_veg },
  { slug: 'biryani', title: 'Biryani and kebabs', blurb: 'Dum biryani, Mughlai and more', test: serves(/biryani|mughlai|punjabi|north indian/i) },
  { slug: 'sweet-tooth', title: 'Sweet tooth', blurb: 'Cakes, desserts and shakes', test: serves(/dessert|bakery/i) },
  { slug: 'healthy', title: 'Eat healthy', blurb: 'Bowls, salads and light meals', test: serves(/healthy|salad/i) },
  { slug: 'date-night', title: 'Date night', blurb: '₹600 or more for two', test: (r) => r.cost_for_two >= 600 },
];

/** Collections with at least one restaurant, for the home page. */
export function CollectionsShelf({ restaurants }) {
  // Each card takes a picture no earlier card uses, when it can.
  const used = new Set();
  const cards = COLLECTIONS.map((c) => ({ ...c, found: restaurants.filter(c.test) })).filter((c) => c.found.length).map((c) => {
    const image = (c.found.find((r) => !used.has(r.image)) ?? c.found[0]).image;
    used.add(image);
    return { ...c, image };
  });
  return (
    <Shelf title="Collections" className="collections">
      {cards.map((c) => (
        <li key={c.slug}>
          <Link to={`/collections/${c.slug}`}>
            <img src={c.image} alt="" width="640" height="480" />
            <span><strong>{c.title}</strong><small>{c.found.length} {c.found.length === 1 ? 'place' : 'places'}</small></span>
          </Link>
        </li>
      ))}
    </Shelf>
  );
}

export function Collection() {
  const { slug } = useParams();
  const veg = useVegQuery();
  const { data: restaurants, error } = useLoad(`/restaurants${veg ? `?${veg}` : ''}`);
  const favourites = useFavourites();
  const { place } = usePlace();
  const collection = COLLECTIONS.find((c) => c.slug === slug);
  const back = <Link className="back" to="/"><ArrowLeft size={17} aria-hidden /> All restaurants</Link>;
  if (!collection) return <div className="notice">{back}<Heading>Collection not found</Heading></div>;
  const found = restaurants?.filter(collection.test).map((r) => ({ ...r, km: distanceKm(place, r) }));
  return (
    <>
      {back}
      <Heading>{collection.title}</Heading>
      <p>{collection.blurb}{found && `. ${found.length} ${found.length === 1 ? 'place' : 'places'}`}{veg && ', in Veg mode'}</p>
      {error && <p className="error" role="alert">{error}</p>}
      {!found && !error && <p role="status">Loading restaurants…</p>}
      {found?.length === 0 && <p>Nothing here right now. Please check back soon.</p>}
      <ul className="grid">{found?.map((r) => <RestaurantCard key={r.id} r={r} favourites={favourites} />)}</ul>
    </>
  );
}
