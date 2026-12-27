import { Flag } from 'lucide-react';
import { api } from './api.js';
import { useAction, useLoad } from './hooks.js';
import { PhotoRow, Stars } from './Ratings.jsx';

const DECIDED = { hidden: 'Hidden', kept: 'Kept' };

function Report({ report: p, onDecide, busy }) {
  return (
    <li className="review review-report">
      <p><Stars value={p.rating} /> <strong>{p.customer}</strong> on <strong>{p.restaurant}</strong>, order #{p.id}</p>
      {p.comment && <p>“{p.comment}”</p>}
      <PhotoRow photos={p.photos} />
      <p className="report-reason"><Flag size={15} aria-hidden="true" /> {p.restaurant} says: {p.reason}</p>
      {p.status === 'open'
        ? <div className="row">
            <button className="button" disabled={busy} aria-label={`Hide the review on order ${p.id}`} onClick={() => onDecide(p.id, 'hide')}>Hide review</button>
            <button className="button secondary" disabled={busy} aria-label={`Keep the review on order ${p.id}`} onClick={() => onDecide(p.id, 'keep')}>Keep it</button>
          </div>
        : <p className="report-state">{DECIDED[p.status]}</p>}
    </li>
  );
}

/** Reviews that restaurant owners asked Tomato to hide. Hiding removes the words and photos; the stars still count. */
export default function ReviewReports() {
  const { data: reports, error, reload } = useLoad('/admin/review-reports');
  const { busy, error: decideError, run } = useAction();
  const decide = (id, decision) => run(async () => { await api(`/admin/review-reports/${id}`, { method: 'POST', body: { decision } }); await reload(); });
  if (!reports?.length && !error) return null;
  const open = reports?.filter((p) => p.status === 'open') ?? [];
  const decided = reports?.filter((p) => p.status !== 'open') ?? [];
  return (
    <section className="review-reports">
      <h2>Reported reviews{open.length > 0 && ` (${open.length})`}</h2>
      <p>Hide a review that is about another restaurant, abusive or shares personal details. Keep honest ones, even harsh ones. Hiding removes the words and photos; the stars still count. The owner is told either way.</p>
      {(error || decideError) && <p className="error" role="alert">{error || decideError}</p>}
      {open.length > 0 && <ul className="report-list">{open.map((p) => <Report key={p.id} report={p} onDecide={decide} busy={busy} />)}</ul>}
      {decided.length > 0 && (
        <details><summary>Decided in the last 30 days ({decided.length})</summary><ul className="report-list">{decided.map((p) => <Report key={p.id} report={p} />)}</ul></details>
      )}
    </section>
  );
}
