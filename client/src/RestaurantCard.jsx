import { Clock, Leaf, MapPin, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { HYGIENE_LABELS, closedText } from './Bits.jsx';
import { FavouriteButton } from './Favourites.jsx';
import { formatKm } from './geo.js';
import { Rating } from './Ratings.jsx';

export default function RestaurantCard({ r, favourites, as: Tag = 'li' }) {
  const tooFar = r.km > r.delivery_km;
  return (
    <Tag className={r.is_open && !tooFar ? 'card' : 'card closed'}>
      <Link to={`/restaurants/${r.id}`}>
        <img src={r.image} alt="" width="640" height="480" />
        {r.deal ? <p className="offer-tag">{r.deal.text}</p> : r.offer && <p className="offer-tag">{r.offer.percent_off}% off up to ₹{r.offer.max_discount}</p>}
        <h3>{r.name}</h3>
        <p>{r.cuisines}</p>
        {r.matched_dishes.length > 0 && <p className="match">Serves {r.matched_dishes.slice(0, 2).join(', ')}</p>}
        <p className="meta">
          <Rating value={r.rating} count={r.rating_count} />
          <span><Clock size={15} aria-hidden /> {r.eta_minutes} min</span>
          <span><MapPin size={15} aria-hidden /> {r.area}{r.km !== null && `, ${formatKm(r.km)}`}</span>
          <span>₹{r.cost_for_two} for two</span>
          {r.pure_veg && <span className="veg"><Leaf size={15} aria-hidden /> Pure veg</span>}
          {['excellent', 'very_good'].includes(r.hygiene_rating) && <span><ShieldCheck size={15} aria-hidden /> Hygiene: {HYGIENE_LABELS[r.hygiene_rating]}</span>}
          {tooFar ? <strong>Too far to deliver</strong> : !r.is_open && <strong>{closedText(r)}</strong>}
        </p>
      </Link>
      <FavouriteButton favourites={favourites} restaurant={r} />
    </Tag>
  );
}
