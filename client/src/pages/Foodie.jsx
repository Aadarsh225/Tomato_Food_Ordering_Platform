import { Link, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { Checkbox } from '../Bits.jsx';
import Heading from '../Heading.jsx';
import { useAction, useLoad } from '../hooks.js';
import { ReviewBody, Stars } from '../Ratings.jsx';

const monthYear = (value) => new Date(value).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

/** A customer's public page: first name, foodie level and reviews. */
export default function Foodie() {
  const { id } = useParams();
  const { data: f, error, reload } = useLoad(`/foodies/${id}`);
  const { busy, error: saveError, run } = useAction();
  const setPublic = (event) => run(() => api('/foodies/me', { method: 'PUT', body: { public: event.target.checked } }).then(reload));
  if (error) return <div className="notice"><Heading>Foodie not found</Heading><p>{error}</p><Link to="/">Go to the home page</Link></div>;
  if (!f) return <p role="status">Loading profile…</p>;
  const count = f.reviews.length;
  return (
    <>
      <section className="foodie-head">
        <span className="avatar" aria-hidden>{f.name[0]?.toUpperCase()}</span>
        <div>
          <Heading>{f.name}</Heading>
          <p><strong className="level">{f.level}</strong> {count} {count === 1 ? 'review' : 'reviews'}, {f.photo_count} {f.photo_count === 1 ? 'photo' : 'photos'}. On Tomato since {monthYear(f.created_at)}</p>
        </div>
      </section>
      {f.is_mine && (
        <div className="panel foodie-own">
          <Checkbox label="Show my reviews on this page to everyone" checked={f.profile_public} disabled={busy} onChange={setPublic} />
          <p className="hint">{f.profile_public ? 'Others see your first name and your reviews. Your contact details are never shown.' : 'Only you can see this page, and your reviews no longer link here.'}</p>
          {saveError && <p className="error" role="alert">{saveError}</p>}
        </div>
      )}
      {count === 0 && <p>{f.is_mine ? 'Rate a delivered order and your review appears here.' : 'No reviews yet.'}</p>}
      <div className="menu foodie-reviews"><ul>
        {f.reviews.map((v) => (
          <li key={v.id} className="review">
            <p><Link to={`/restaurants/${v.restaurant_id}`}><strong>{v.restaurant_name}</strong></Link></p>
            <p><Stars value={v.rating} /> {new Date(v.created_at).toLocaleDateString('en-IN', { dateStyle: 'medium' })}</p>
            <ReviewBody review={v} from={v.restaurant_name} />
          </li>
        ))}
      </ul></div>
    </>
  );
}
