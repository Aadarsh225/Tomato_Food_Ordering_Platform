import { Star } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from './api.js';
import { useAuth } from './auth.jsx';
import { useAction, useLoad } from './hooks.js';
import { uploadPhoto } from './PhotoInput.jsx';
import { translate as t } from './lang.jsx';

const MAX_PHOTOS = 3;
const PHOTO_WIDTH = 1280;

export function Rating({ value, count }) {
  if (value == null) return <span>{t('New')}</span>;
  return (
    <span className="rating">
      <Star size={15} aria-hidden fill="currentColor" /> <span className="sr-only">Rated </span>{value.toFixed(1)}{count !== undefined && ` (${count})`}
    </span>
  );
}

export function Stars({ value }) {
  return (
    <span className="stars" role="img" aria-label={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => <Star key={n} size={18} aria-hidden fill={n <= value ? 'currentColor' : 'none'} />)}
    </span>
  );
}

export function PhotoRow({ photos }) {
  if (!photos.length) return null;
  return (
    <p className="review-photos">
      {photos.map((src, i) => <a key={src} href={src} target="_blank" rel="noreferrer"><img src={src} alt={`Photo ${i + 1} from the customer, opens full size`} width="96" height="96" loading="lazy" /></a>)}
    </p>
  );
}

/** A customer's words and photos, and the restaurant's reply. */
export function ReviewBody({ review: v, from }) {
  return (
    <>
      {v.comment && <p>{v.comment}</p>}
      <PhotoRow photos={v.photos} />
      {v.reply && <blockquote className="reply"><strong>Reply from {from}</strong><p>{v.reply}</p></blockquote>}
    </>
  );
}

export function Review({ review: v, from, children }) {
  return (
    <li className="review">
      <p><Stars value={v.rating} /> <strong>{v.customer_id ? <Link to={`/foodies/${v.customer_id}`}>{v.customer}</Link> : v.customer}</strong>, {new Date(v.created_at).toLocaleDateString('en-IN', { dateStyle: 'medium' })}{v.edited_at && ' (edited)'}</p>
      <ReviewBody review={v} from={from} />
      {children}
    </li>
  );
}

/** Redraws a photo smaller. This also drops hidden details such as where it was taken, since others will see it. */
/** Shrinks a photo and saves it afresh, which also drops where and when it was taken. */
export async function cleanPhoto(file) {
  const picture = await createImageBitmap(file).catch(() => { throw new Error('Choose a JPG, PNG or WebP photo.'); });
  const scale = Math.min(1, PHOTO_WIDTH / Math.max(picture.width, picture.height));
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(picture.width * scale), height: Math.round(picture.height * scale) });
  canvas.getContext('2d').drawImage(picture, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('This photo could not be read.'))), 'image/jpeg', 0.85);
  });
}

export function PhotoPicker({ uploadTo, photos, setPhotos, onBusy, note }) {
  const { busy, error, run } = useAction();
  async function upload(event) {
    const files = [...event.target.files];
    event.target.value = '';
    onBusy(true);
    await run(async () => {
      if (files.length > MAX_PHOTOS - photos.length) throw new Error(`You can add up to ${MAX_PHOTOS} photos.`);
      for (const file of files) {
        const path = await uploadPhoto(uploadTo, await cleanPhoto(file));
        setPhotos((list) => [...list, path]);
      }
    });
    onBusy(false);
  }
  return (
    <div>
      {photos.length > 0 && (
        <ul className="photo-list">
          {photos.map((src, i) => (
            <li key={src}><img src={src} alt={`Your photo ${i + 1}`} width="96" height="96" /><button type="button" className="link danger" aria-label={`Remove photo ${i + 1}`} onClick={() => setPhotos(photos.filter((p) => p !== src))}>Remove</button></li>
          ))}
        </ul>
      )}
      {photos.length < MAX_PHOTOS && (
        <label className="field">
          <span>Photos (optional)</span>
          <input type="file" multiple accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={upload} />
          <small role="status">{busy ? 'Uploading…' : `Up to ${MAX_PHOTOS}. ${note}`}</small>
        </label>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}

export function StarInput({ legend, name, value, onChange }) {
  return (
    <fieldset className="star-input">
      <legend>{legend}</legend>
      {[1, 2, 3, 4, 5].map((n) => (
        <label key={n}>
          <input className="sr-only" type="radio" name={name} checked={value === n} onChange={() => onChange(n)} />
          <span className="sr-only">{n} {n === 1 ? 'star' : 'stars'}</span>
          <Star size={30} aria-hidden fill={n <= value ? 'currentColor' : 'none'} />
        </label>
      ))}
    </fieldset>
  );
}

/** What a customer can praise a delivery for, in the order the server keeps them. */
export const COMPLIMENTS = { polite: 'Polite', on_time: 'On time', careful: 'Handled food with care', extra_mile: 'Went the extra mile' };

export function ReviewForm({ order, onSaved }) {
  const [rating, setRating] = useState(0);
  const [agentRating, setAgentRating] = useState(0);
  const [compliments, setCompliments] = useState([]);
  const praise = (c) => setCompliments((list) => (list.includes(c) ? list.filter((x) => x !== c) : [...list, c]));
  const [comment, setComment] = useState('');
  const [photos, setPhotos] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [dishStars, setDishStars] = useState({});
  const [photoDish, setPhotoDish] = useState({});
  // The same dish in two sizes is rated once. Dishes no longer on the menu have no ID.
  const dishes = [...new Map(order.items.filter((i) => i.dish_id).map((i) => [i.dish_id, i.dish]))];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(`/orders/${order.id}/review`, { method: 'POST', body: { rating, agentRating: agentRating || null, compliments: agentRating >= 4 ? compliments : [], comment, photos, dishes: Object.entries(dishStars).map(([id, stars]) => ({ id: Number(id), rating: stars })),
        dishPhotos: photos.filter((p) => photoDish[p]).map((p) => ({ photo: p, id: Number(photoDish[p]) })) } });
      await onSaved();
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }

  return (
    <form className="review-form" onSubmit={save}>
      <h2>How was it?</h2>
      <StarInput legend={`Food from ${order.restaurant_name}`} name="rating" value={rating} onChange={setRating} />
      {order.agent_name && <StarInput legend={`Delivery by ${order.agent_name} (optional)`} name="agent-rating" value={agentRating} onChange={setAgentRating} />}
      {agentRating >= 4 && (
        <div className="filters compliments" role="group" aria-label={`What did ${order.agent_name.split(' ')[0]} do well?`}>
          <p>What did {order.agent_name.split(' ')[0]} do well? (optional)</p>
          {Object.entries(COMPLIMENTS).map(([c, label]) => <button key={c} type="button" className="chip" aria-pressed={compliments.includes(c)} onClick={() => praise(c)}>{label}</button>)}
        </div>
      )}
      {dishes.length > 0 && (
        <details>
          <summary>Rate each dish (optional)</summary>
          {dishes.map(([id, name]) => <StarInput key={id} legend={name} name={`dish-${id}`} value={dishStars[id] ?? 0} onChange={(stars) => setDishStars({ ...dishStars, [id]: stars })} />)}
        </details>
      )}
      <label className="field">
        <span>Review (optional)</span>
        <textarea rows="3" maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} />
        <small>Shown on the restaurant’s page with your first name.</small>
      </label>
      <PhotoPicker note="Anyone can see them." uploadTo={`/orders/${order.id}/photos`} photos={photos} setPhotos={setPhotos} onBusy={setUploading} />
      {photos.length > 0 && dishes.length > 0 && (
        <>
        <p id="photo-dishes-note">Which dish is in each photo? (optional) It will show with that dish on the menu.</p>
        <ul className="photo-dishes" aria-describedby="photo-dishes-note">
          {photos.map((src, i) => (
            <li key={src}>
              <img src={src} alt="" width="48" height="48" />
              <label className="field">
                <span>Photo {i + 1} shows</span>
                <select value={photoDish[src] ?? ''} onChange={(e) => setPhotoDish({ ...photoDish, [src]: e.target.value })}>
                  <option value="">Not one dish</option>
                  {dishes.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
              </label>
            </li>
          ))}
        </ul>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="button" disabled={busy || uploading || !rating}>Send rating</button>
    </form>
  );
}

const SKIPPED = 'tomato.rate-skipped';

/** On the home page: the customer's latest unrated order, rated with one tap. "Not now" hides it until the next order. */
export function QuickRate() {
  const { user } = useAuth();
  return user?.role === 'customer' ? <QuickRateCard /> : null;
}

function QuickRateCard() {
  const { data: order } = useLoad('/orders/to-rate');
  const { busy, error, run } = useAction();
  const [rated, setRated] = useState(null);
  const [skipped, setSkipped] = useState(() => Number(localStorage.getItem(SKIPPED)) || 0);
  if (rated) return <p className="quick-rate" role="status">{t('Thanks! You gave {name} {n} stars.', { name: rated.restaurant_name, n: rated.stars })}</p>;
  if (!order || order.id <= skipped) return null;
  const rate = (stars) => run(async () => {
    await api(`/orders/${order.id}/review`, { method: 'POST', body: { rating: stars } });
    setRated({ ...order, stars });
  });
  const skip = () => { localStorage.setItem(SKIPPED, String(order.id)); setSkipped(order.id); };
  return (
    <section className="quick-rate" aria-labelledby="quick-rate-title">
      <h2 id="quick-rate-title">{t('How was your order from {name}?', { name: order.restaurant_name })}</h2>
      <div className="row">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} className="star-button" disabled={busy} onClick={() => rate(n)} aria-label={t(n === 1 ? '{n} star' : '{n} stars', { n })}>
            <Star size={30} aria-hidden />
          </button>
        ))}
      </div>
      <p><Link to={`/orders/${order.id}`}>{t('Write a review')}</Link> · <button className="link" onClick={skip}>{t('Not now')}</button></p>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
