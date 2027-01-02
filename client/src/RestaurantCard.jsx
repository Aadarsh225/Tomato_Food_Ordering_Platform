import { Clock, Leaf, MapPin, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { HYGIENE_LABELS, closedText, closesSoon } from './Bits.jsx';
import { FavouriteButton } from './Favourites.jsx';
import { formatKm } from './geo.js';
import { Rating } from './Ratings.jsx';
import { translate as t } from './lang.jsx';

export default function RestaurantCard({ r, favourites, as: Tag = 'li', onOpen }) {
  const tooFar = r.km > r.delivery_km;
  return (
    <Tag className={r.is_open && !tooFar ? 'card' : 'card closed'}>
      <Link to={`/restaurants/${r.id}`} onClick={onOpen}>
        <img src={r.image} alt="" width="640" height="480" />
        {r.deal ? <p className="offer-tag">{r.deal.text}</p> : r.offer && <p className="offer-tag">{r.offer.percent_off}% off up to ₹{r.offer.max_discount}</p>}
        {r.sponsored && <p className="sponsored">{t('Sponsored')}</p>}
        <h3>{r.name}</h3>
        <p>{r.cuisines}</p>
        {r.matched_dishes.length > 0 && <p className="match">Serves {r.matched_dishes.slice(0, 2).join(', ')}</p>}
        <p className="meta">
          <Rating value={r.rating} count={r.rating_count} />
          <span><Clock size={15} aria-hidden /> {t('{n} min', { n: r.eta_minutes })}</span>
          <span><MapPin size={15} aria-hidden /> {r.area}{r.km !== null && `, ${formatKm(r.km)}`}</span>
          <span>{t('₹{n} for two', { n: r.cost_for_two })}</span>
          {r.pure_veg && <span className="veg"><Leaf size={15} aria-hidden /> {t('Pure veg')}</span>}
          {['excellent', 'very_good'].includes(r.hygiene_rating) && <span><ShieldCheck size={15} aria-hidden /> Hygiene: {HYGIENE_LABELS[r.hygiene_rating]}</span>}
          {tooFar ? <strong>{t('Too far to deliver')}</strong> : !r.is_open && <strong>{closedText(r)}</strong>}
          {!tooFar && closesSoon(r) && <strong className="closing-soon">{t('Closes in {n} min', { n: closesSoon(r) })}</strong>}
        </p>
      </Link>
      <FavouriteButton favourites={favourites} restaurant={r} />
    </Tag>
  );
}
