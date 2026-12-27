import { ArrowLeft, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { Checkbox, formatTime, statusLabels } from '../Bits.jsx';
import { Thread } from '../Chat.jsx';
import Heading from '../Heading.jsx';
import { useAction, useLoad } from '../hooks.js';
import { PhotoPicker, PhotoRow, StarInput, Stars } from '../Ratings.jsx';
import { useAuth } from '../auth.jsx';

const problemLabels = {
  missing: 'Something is missing', wrong: 'I got the wrong item', quality: 'The food was not good', late: 'It is taking or took too long', other: 'Something else',
};
const aboutDishes = ['missing', 'wrong', 'quality'];

function AskForm({ order, onSent }) {
  const [problem, setProblem] = useState('');
  const [itemIds, setItemIds] = useState([]);
  const [photos, setPhotos] = useState([]);
  const [uploading, setUploading] = useState(false);
  const { busy, error, run } = useAction();
  const needsDishes = aboutDishes.includes(problem);
  const toggle = (id) => setItemIds(itemIds.includes(id) ? itemIds.filter((i) => i !== id) : [...itemIds, id]);
  const send = (event) => {
    event.preventDefault();
    const details = new FormData(event.currentTarget).get('details');
    run(async () => {
      await api(`/support/${order.id}`, { method: 'POST', body: { problem, itemIds: needsDishes ? itemIds : [], details, photos } });
      await onSent();
    });
  };
  return (
    <form className="review-form" onSubmit={send}>
      <label className="field">
        <span>What went wrong?</span>
        <select required value={problem} onChange={(e) => setProblem(e.target.value)}>
          <option value="" disabled>Choose one</option>
          {order.problems.map((p) => <option key={p} value={p}>{problemLabels[p]}</option>)}
        </select>
      </label>
      {needsDishes && (
        <fieldset className="plain">
          <legend>Which dishes?</legend>
          {order.items.map((i) => <Checkbox key={i.id} label={`${i.quantity} × ${i.name}`} checked={itemIds.includes(i.id)} onChange={() => toggle(i.id)} />)}
        </fieldset>
      )}
      <label className="field">
        <span>What happened?{needsDishes && ' (optional)'}</span>
        <textarea name="details" rows="3" required={!needsDishes} minLength={needsDishes ? undefined : 3} maxLength={500} />
      </label>
      <PhotoPicker uploadTo={`/support/${order.id}/photos`} photos={photos} setPhotos={setPhotos} onBusy={setUploading} note="Only Tomato support is shown them." />
      {error && <p className="error" role="alert">{error}</p>}
      <button className="button" disabled={busy || uploading || !problem || (needsDishes && !itemIds.length)}>Send to support</button>
    </form>
  );
}

/** A customer's request for help with one order. */
export function OrderHelp() {
  const { id } = useParams();
  const { data: o, error, reload } = useLoad(`/support/${encodeURIComponent(id)}`);
  const back = <Link className="back" to={`/orders/${encodeURIComponent(id)}`}><ArrowLeft size={17} aria-hidden /> Back to the order</Link>;
  if (!o) return <>{back}{error ? <p className="error" role="alert">{error}</p> : <p role="status">Loading…</p>}</>;
  const { request } = o;
  const canAsk = o.problems.length > 0 && !request?.is_open;
  return (
    <>
      {back}
      <Heading>Help with order #{o.id}</Heading>
      {request && (
        <section className="step">
          <h2>{problemLabels[request.problem]}</h2>
          <p>{request.is_open ? 'Support will answer here.' : 'This request is closed.'} Sent {formatTime(request.created_at)}.</p>
          <PhotoRow photos={request.photos} />
          <Thread messages={request.messages} who="Support" empty="No messages yet." isClosed={!request.is_open}
            onSend={async (text) => { await api(`/support/${o.id}/messages`, { method: 'POST', body: { text } }); await reload(); }} />
          {request.can_rate && <RateHelp orderId={o.id} onRated={reload} />}
          {request.help_rating && <p className="rated-help">You rated this help {request.help_rating} out of 5. Thank you.</p>}
        </section>
      )}
      {canAsk && (
        <section className="step">
          {request && <h2>Still need help?</h2>}
          <AskForm key={request?.id} order={o} onSent={reload} />
        </section>
      )}
      {!canAsk && !request && <p>You can ask for help for 7 days after an order.</p>}
    </>
  );
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** A customer's refund history, from the server's customerRisk. */
export const riskText = (r) => `${r.cleared_at ? `Since an admin cleared it on ${formatTime(r.cleared_at)}` : 'In the last 60 days'}: ${plural(r.refunds, 'refund')}${r.refunds ? ` (₹${r.refunded})` : ''}, ${plural(r.complaints, 'complaint')} about dishes, ${plural(r.orders, 'delivered order')}${r.cod_refusals ? `. ${plural(r.cod_refusals, 'cash order')} refused at the door` : ''}.`;

/** Shown before a refund. A flagged customer gets a warning, so a refund is a decision, not a habit. */
export function RiskNote({ risk: r }) {
  if (!r.flagged) return <p className="risk"><small>{riskText(r)}</small></p>;
  return <p className="risk-warning" role="note"><TriangleAlert size={18} aria-hidden /> <span><strong>Flagged for refunds.</strong> {riskText(r)} Check the photos and the restaurant before refunding.</span></p>;
}

function RequestCard({ request: s, reload }) {
  const { busy, error, run } = useAction();
  const dishes = s.items.filter((i) => s.item_ids.includes(i.id));
  const worth = dishes.reduce((sum, i) => sum + i.price * i.quantity, 0);
  const act = (action, body) => run(async () => { await api(`/admin/support/${s.id}/${action}`, { method: 'POST', body }); await reload(); });
  const refund = (event) => {
    event.preventDefault();
    const amount = Number(new FormData(event.currentTarget).get('amount'));
    const flagged = s.customer_risk.flagged ? ` ${s.customer_name} is flagged for refunds.` : '';
    if (confirm(`Add ₹${amount} to ${s.customer_name}'s wallet? This can be done once for an order.${flagged}`)) act('refund', { amount });
  };
  return (
    <li className="request-card">
      <h3>#{s.order_id} · {problemLabels[s.problem]}</h3>
      <p>{s.customer_name}, {s.customer_phone} · {s.restaurant_name}{s.agent_name && ` · delivered by ${s.agent_name}`} · {statusLabels[s.order_status]}</p>
      <p>Sent {formatTime(s.created_at)}</p>
      {dishes.length > 0 && <ul className="summary">{dishes.map((i) => <li key={i.id}>{i.quantity} × {i.name}, ₹{i.price * i.quantity}</li>)}</ul>}
      <PhotoRow photos={s.photos} />
      {s.kitchen_answer && <p className="kitchen-answer"><strong>{s.restaurant_name} {s.kitchen_disputes ? 'disagrees' : 'agrees'}:</strong> {s.kitchen_answer} <small>({formatTime(s.kitchen_answered_at)})</small></p>}
      {!s.kitchen_answer && s.is_open && s.has_kitchen_login && ['missing', 'wrong', 'quality'].includes(s.problem) && <p><small>{s.restaurant_name} has not answered yet.</small></p>}
      {s.door_photo && <p>Left at the door. <a href={s.door_photo} target="_blank" rel="noreferrer">See the agent's photo</a></p>}
      <Thread messages={s.messages} who={s.customer_name.split(' ')[0]} empty="The customer did not add a message." isClosed={!s.is_open}
        onSend={async (text) => { await api(`/admin/support/${s.id}/messages`, { method: 'POST', body: { text } }); await reload(); }} />
      {error && <p className="error" role="alert">{error}</p>}
      {s.refunded && <p>Refunded ₹{s.refunded} to the wallet.</p>}
      {s.is_open && <RiskNote risk={s.customer_risk} />}
      {s.is_open && (
        <div className="support-actions">
          {!s.refunded && s.refundable > 0 && (
            <form className="row" onSubmit={refund}>
              <label className="field"><span>Refund to wallet (₹)</span><input name="amount" type="number" required min={1} max={s.refundable} defaultValue={Math.min(worth, s.refundable) || ''} /><small>Up to ₹{s.refundable}</small></label>
              <button className="button" disabled={busy}>Refund</button>
            </form>
          )}
          <button className="button secondary" disabled={busy} aria-label={`Close request for order ${s.order_id}`} onClick={() => act('close')}>Close request</button>
        </div>
      )}
    </li>
  );
}

/** After support closes a request, the customer can say how the help was, once, within a week. */
function RateHelp({ orderId, onRated }) {
  const [rating, setRating] = useState(0);
  const { busy, error, run } = useAction();
  const send = (event) => {
    event.preventDefault();
    const comment = new FormData(event.currentTarget).get('comment');
    run(async () => { await api(`/support/${orderId}/rating`, { method: 'POST', body: { rating, comment } }); await onRated(); });
  };
  return (
    <form className="review-form rate-help" onSubmit={send}>
      <StarInput legend="How was the help you got?" name="help-rating" value={rating} onChange={setRating} />
      <label className="field"><span>Anything to add? (optional)</span><textarea name="comment" rows={2} maxLength={300} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row"><button className="button" disabled={busy || !rating}>Send rating</button></div>
    </form>
  );
}

/** For admins: how customers rated the help in the last 30 days, by who closed each request. */
function HelpRatings() {
  const { data } = useLoad('/admin/support/ratings');
  if (!data?.people.length) return null;
  return (
    <details className="help-ratings">
      <summary>How customers rated our help, last 30 days</summary>
      <ul className="lines">{data.people.map((p) => <li key={p.name}><span className="grow">{p.name}</span><Stars value={Math.round(p.average)} /> {p.average} from {p.rated} {p.rated === 1 ? 'rating' : 'ratings'}</li>)}</ul>
      {data.low.length > 0 && <>
        <h3>Low ratings</h3>
        <ul className="lines">{data.low.map((l) => <li key={l.order_id}><span className="grow">Order #{l.order_id}, {l.rating} {l.rating === 1 ? 'star' : 'stars'}{l.comment && `: “${l.comment}”`}<br /><small>Closed by {l.closed_by ?? 'someone no longer on the team'}</small></span></li>)}</ul>
      </>}
    </details>
  );
}

export function AdminSupport() {
  const isAdmin = useAuth().user.role === 'admin';
  const [status, setStatus] = useState('open');
  const { data: requests, error, reload } = useLoad(`/admin/support?status=${status}`);
  return (
    <>
      <Heading>Help requests</Heading>
      {isAdmin && <HelpRatings />}
      <div className="filters" role="group" aria-label="Status">
        {['open', 'closed'].map((s) => <button key={s} className="chip" aria-pressed={status === s} onClick={() => setStatus(s)}>{s === 'open' ? 'Open' : 'Closed'}</button>)}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {!requests && !error && <p role="status">Loading requests…</p>}
      {requests?.length === 0 && <p>{status === 'open' ? 'Nobody is waiting for help.' : 'No closed requests yet.'}</p>}
      <ul className="order-cards">{requests?.map((s) => <RequestCard key={s.id} request={s} reload={reload} />)}</ul>
    </>
  );
}
