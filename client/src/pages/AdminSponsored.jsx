import { api } from '../api.js';
import { cityName } from '../geo.js';
import Heading from '../Heading.jsx';
import { useAction, useLoad } from '../hooks.js';
import { sponsorResults, weekText } from './Partners.jsx';

function Request({ s, reload }) {
  const { busy, error, run } = useAction();
  const answer = (approve) => run(async () => { await api(`/admin/sponsored/${s.id}`, { method: 'POST', body: { approve } }); await reload(); });
  return (
    <li>
      <span className="grow"><strong>{s.restaurant}</strong><br /><small>{weekText(s.week)} · {cityName(s.city) || 'No city'} · ₹{s.fee}</small>{s.results && <><br /><small>{sponsorResults(s.results)}</small></>}</span>
      {s.status === 'pending'
        ? <span className="row">
            <button className="button secondary" disabled={busy} onClick={() => answer(false)}>Decline</button>
            <button className="button" disabled={busy} onClick={() => answer(true)}>Approve</button>
          </span>
        : <span className={`status ${s.status === 'approved' ? 'active' : 'declined'}`}>{s.status === 'approved' ? 'Approved' : 'Declined'}</span>}
      {error && <p className="error" role="alert">{error}</p>}
    </li>
  );
}

/** Restaurants asking to be featured for a week. Approving takes the fee off that week's payout. */
export default function AdminSponsored() {
  const { data, error, reload } = useLoad('/admin/sponsored');
  return (
    <>
      <Heading>Sponsored restaurants</Heading>
      <p>An approved restaurant appears at the top of the home page in its city for the week, labelled Sponsored. Up to {data?.slots ?? 3} a city each week. The fee comes off that week's payout.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading requests…</p>}
      {data && (data.requests.length
        ? <ul className="lines payout-list">{data.requests.map((s) => <Request key={s.id} s={s} reload={reload} />)}</ul>
        : <p>No requests for this week or later, and no sponsored weeks in the last two months.</p>)}
    </>
  );
}
