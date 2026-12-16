import { Star } from 'lucide-react';
import { useState } from 'react';
import { api } from './api.js';

export function Rating({ value, count }) {
  if (value == null) return <span>New</span>;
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

function StarInput({ legend, name, value, onChange }) {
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

export function ReviewForm({ order, onSaved }) {
  const [rating, setRating] = useState(0);
  const [agentRating, setAgentRating] = useState(0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(`/orders/${order.id}/review`, { method: 'POST', body: { rating, agentRating: agentRating || null, comment } });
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
      <label className="field">
        <span>Review (optional)</span>
        <textarea rows="3" maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} />
        <small>Shown on the restaurant’s page with your first name.</small>
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="button" disabled={busy || !rating}>Send rating</button>
    </form>
  );
}
