import { useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { formatTime, statusLabels } from '../Bits.jsx';
import ChangePassword from '../ChangePassword.jsx';
import Heading from '../Heading.jsx';
import { useAction, useLoad } from '../hooks.js';
import MenuEditor from '../MenuEditor.jsx';
import { Review } from '../Ratings.jsx';

export function KitchenMenu() {
  const { data: r, error, reload } = useLoad('/kitchen/menu');
  return (
    <>
      <Heading>Menu</Heading>
      {error && <p className="error" role="alert">{error}</p>}
      {!r && !error && <p role="status">Loading menu…</p>}
      {r && <MenuEditor restaurant={r} base="/kitchen" addTo="/kitchen/items" reload={reload} />}
    </>
  );
}

function Reply({ review: v, reload }) {
  const [open, setOpen] = useState(false);
  const { busy, error, run } = useAction();
  const send = (reply) => run(async () => {
    await api(`/kitchen/reviews/${v.id}/reply`, { method: 'PUT', body: { reply } });
    await reload();
    setOpen(false);
  });
  if (!open) {
    return (
      <div className="row actions">
        <button className="link" aria-label={`${v.reply ? 'Edit reply to' : 'Reply to'} ${v.customer}, order ${v.id}`} onClick={() => setOpen(true)}>{v.reply ? 'Edit reply' : 'Reply'}</button>
        {v.reply && <button className="link danger" disabled={busy} aria-label={`Remove reply to ${v.customer}, order ${v.id}`} onClick={() => send('')}>Remove reply</button>}
        {error && <span className="error" role="alert">{error}</span>}
      </div>
    );
  }
  return (
    <form className="reply-form" onSubmit={(e) => { e.preventDefault(); send(new FormData(e.currentTarget).get('reply')); }}>
      <label className="field"><span>Your reply to {v.customer}</span><textarea name="reply" rows="2" required autoFocus maxLength={500} defaultValue={v.reply ?? ''} /><small>Anyone can see it.</small></label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row"><button className="button" disabled={busy}>Save reply</button><button type="button" className="link" onClick={() => setOpen(false)}>Cancel</button></div>
    </form>
  );
}

export function KitchenReviews() {
  const { data: reviews, error, reload } = useLoad('/kitchen/reviews');
  return (
    <>
      <Heading>Reviews</Heading>
      {error && <p className="error" role="alert">{error}</p>}
      {!reviews && !error && <p role="status">Loading reviews…</p>}
      {reviews?.length === 0 && <p>Reviews appear here once customers rate their orders.</p>}
      <div className="menu"><ul>{reviews?.map((v) => <Review key={v.id} review={v} from="you"><Reply review={v} reload={reload} /></Review>)}</ul></div>
      {reviews?.length === 100 && <p>Showing the latest 100 reviews.</p>}
    </>
  );
}

export function KitchenHistory() {
  const { data: orders, error } = useLoad('/kitchen/history');
  return (
    <>
      <Heading>Past orders</Heading>
      {error && <p className="error" role="alert">{error}</p>}
      {!orders && !error && <p role="status">Loading orders…</p>}
      {orders?.length === 0 && <p>Orders appear here once the delivery agent has picked them up.</p>}
      <ul className="lines history">
        {orders?.map((o) => (
          <li key={o.id}>
            <span className="grow">
              {o.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}<br />
              <small>#{o.id}, {formatTime(o.created_at)}{o.cancel_reason && `. ${o.cancel_reason}`}</small>
            </span>
            <span className={`status ${o.status}`}>{statusLabels[o.status]}</span>
            <span className="amount">₹{o.subtotal}</span>
          </li>
        ))}
      </ul>
      {orders?.length === 100 && <p>Showing the latest 100 orders.</p>}
    </>
  );
}

export function KitchenAccount() {
  const { user } = useAuth();
  return (
    <>
      <Heading>Your account</Heading>
      <dl className="details">
        <dt>Name</dt><dd>{user.name}</dd>
        <dt>Email</dt><dd>{user.email}</dd>
        <dt>Mobile</dt><dd>{user.phone}</dd>
      </dl>
      <ChangePassword />
    </>
  );
}
