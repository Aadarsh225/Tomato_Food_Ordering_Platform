import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { Field } from '../AuthForm.jsx';
import { formatTime, hoursText } from '../Bits.jsx';
import Heading from '../Heading.jsx';
import { useAction, useLoad } from '../hooks.js';
import { RestaurantForm } from './AdminRestaurants.jsx';

/** Where restaurant owners apply to join. Open to visitors. */
export function Partner() {
  const navigate = useNavigate();
  const [sent, setSent] = useState(null);
  const apply = async (body, f) => {
    const owner = { name: f.get('owner_name'), email: f.get('owner_email'), phone: f.get('owner_phone'), password: f.get('owner_password') };
    await api('/partners/apply', { method: 'POST', body: { ...body, owner } });
    setSent({ name: body.name, email: owner.email });
    window.scrollTo(0, 0);
  };
  if (sent) {
    return (
      <div className="notice" role="status">
        <Heading>Application sent</Heading>
        <p>Thank you. We review each restaurant within two working days. Once {sent.name} is approved, log in with {sent.email} and the password you chose, add your menu, then open for orders.</p>
        <Link to="/">Back to Tomato</Link>
      </div>
    );
  }
  return (
    <>
      <Heading>Add your restaurant</Heading>
      <p className="partner-intro">Reach hungry customers in Bhubaneswar, Cuttack and Puri. Tomato keeps 20% of food sales and pays you the rest every Monday, with packaging charges in full.</p>
      <RestaurantForm submit="Send application" partner uploadTo="/partners/photo" onSave={apply} onClose={() => navigate('/')}>
        <fieldset className="owner-fields">
          <legend>Your login</legend>
          <Field label="Your full name" name="owner_name" autoComplete="name" minLength={2} maxLength={80} />
          <Field label="Email" name="owner_email" type="email" autoComplete="username" maxLength={200} />
          <Field label="Mobile number" name="owner_phone" type="tel" inputMode="numeric" autoComplete="tel-national" pattern="[6-9][0-9]{9}" title="10-digit Indian mobile number" hint="10 digits, without +91" />
          <Field label="Password" name="owner_password" type="password" autoComplete="new-password" minLength={8} maxLength={128} hint="At least 8 characters. You log in with this once approved." />
        </fieldset>
      </RestaurantForm>
    </>
  );
}

function Application({ a, onDone }) {
  const [rejecting, setRejecting] = useState(false);
  const { busy, error, run } = useAction();
  const answer = (path, body) => run(() => api(`/admin/applications/${a.id}/${path}`, { method: 'POST', body }).then(onDone));
  return (
    <li className="application">
      <img src={a.image} alt="" width="640" height="480" />
      <div>
        <h2>{a.name}</h2>
        <p>{a.cuisines}. {a.area}. ₹{a.cost_for_two} for two. {a.pure_veg ? 'Pure veg. ' : ''}{hoursText(a)}. Delivery in {a.eta_minutes} min{a.packaging_fee > 0 && `, packaging ₹${a.packaging_fee}`}.</p>
        <p>Owner: {a.owner_name}, {a.email}, {a.phone}. Applied {formatTime(a.created_at)}</p>
        {a.status === 'approved' && <p className="status active">Approved. <Link to={`/admin/restaurants/${a.restaurant_id}`}>Open the restaurant</Link></p>}
        {a.status === 'rejected' && <p className="status blocked">Rejected: {a.reject_reason}</p>}
        {error && <p className="error" role="alert">{error}</p>}
        {a.status === 'pending' && (rejecting ? (
          <form className="cancel-form" onSubmit={(e) => { e.preventDefault(); answer('reject', { reason: new FormData(e.currentTarget).get('reason') }); }}>
            <Field label="Why are you rejecting it?" name="reason" autoFocus minLength={3} maxLength={200} hint="The owner sees this by email, when email is set up." />
            <div className="row"><button className="button" disabled={busy}>Reject</button><button type="button" className="link" onClick={() => setRejecting(false)}>Back</button></div>
          </form>
        ) : (
          <div className="row actions">
            <button className="button" disabled={busy} onClick={() => answer('approve')}>Approve</button>
            <button className="link danger" disabled={busy} onClick={() => setRejecting(true)}>Reject</button>
          </div>
        ))}
      </div>
    </li>
  );
}

export function AdminApplications() {
  const { data: list, error, reload } = useLoad('/admin/applications');
  return (
    <>
      <Heading>Restaurant applications</Heading>
      {error && <p className="error" role="alert">{error}</p>}
      {!list && !error && <p role="status">Loading applications…</p>}
      {list?.length === 0 && <p>Owners apply from the “Add your restaurant” page. Their applications appear here.</p>}
      <ul className="applications">{list?.map((a) => <Application key={a.id} a={a} onDone={reload} />)}</ul>
    </>
  );
}

export const weekText = (start) => {
  const from = new Date(`${start}T00:00:00+05:30`);
  const to = new Date(from.getTime() + 6 * 86_400_000);
  const day = (d) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
  return `${day(from)} to ${day(to)}`;
};

export const paidOn = (paid) => new Date(paid.paid_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

export function KitchenPayouts() {
  const { data, error } = useLoad('/kitchen/payouts');
  return (
    <>
      <Heading>Payouts</Heading>
      {error && <p className="error" role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading payouts…</p>}
      {data && (
        <>
          <p>Each week runs Monday to Sunday and is paid the next Monday. Tomato keeps {data.percent}% of food sales from delivered orders and of dining bills paid through Tomato; packaging charges are yours in full. Coupons and Gold savings are paid by Tomato. Your own deals, your dining discount and Food Rescue prices come off your sales. A sponsored week's fee comes off that week's payout.</p>
          <div className="table-scroll">
            <table className="payouts">
              <thead><tr><th scope="col">Week</th><th scope="col">Orders</th><th scope="col">Food sales</th><th scope="col">Dining</th><th scope="col">Packaging</th><th scope="col">Commission</th><th scope="col">Sponsored</th><th scope="col">Payout</th><th scope="col">Paid</th></tr></thead>
              <tbody>
                {data.weeks.map((w, i) => (
                  <tr key={w.week}>
                    <th scope="row">{weekText(w.week)}{i === 0 && <small> (this week, so far)</small>}</th>
                    <td>{w.orders}</td><td>₹{w.sales}</td><td>₹{w.dining}</td><td>₹{w.packaging}</td><td>−₹{w.commission}</td><td>{w.sponsored ? `−₹${w.sponsored}` : '—'}</td><td><strong>{w.payout < 0 ? `−₹${-w.payout}` : `₹${w.payout}`}</strong></td>
                    <td>{w.paid ? <>₹{w.paid.amount} on {paidOn(w.paid)}{w.paid.reference && <><br /><small>Ref. {w.paid.reference}</small></>}</> : i === 0 ? 'Week not over' : w.payout > 0 ? 'Not paid yet' : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Sponsor />
        </>
      )}
    </>
  );
}

const SPONSOR_STATUS = { pending: 'Waiting for Tomato', approved: 'Approved', declined: 'Not approved' };
const count = (n, one, many) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;
/** What a sponsored week brought: people who saw the card, who tapped it, and their orders. */
export const sponsorResults = ({ views, taps, orders, sales }) =>
  `${count(views, 'person saw it', 'people saw it')} · ${count(taps, 'tapped', 'tapped')} · ${count(orders, 'order', 'orders')} worth ₹${sales.toLocaleString('en-IN')}`;

/** Asking to be featured at the top of the home page in the restaurant's city for a week. */
function Sponsor() {
  const { data, reload } = useLoad('/kitchen/sponsored');
  const { busy, error, run } = useAction();
  const [week, setWeek] = useState('');
  if (!data) return null;
  const free = data.weeks.filter((w) => !data.requests.some((r) => r.week === w));
  return (
    <section className="edit-form">
      <h2>Get featured</h2>
      <p>Appear at the top of the home page in your city for a week, marked as Sponsored. It costs ₹{data.fee} a week, taken off that week's payout once Tomato approves. Nothing is charged if it is not approved. Each week shows how many people saw your card, how many tapped it, and the orders they then placed.</p>
      {data.requests.length > 0 && (
        <ul className="lines">{data.requests.map((r) => <li key={r.id}><span className="grow">{weekText(r.week)}{r.results && <><br /><small>{sponsorResults(r.results)}</small></>}</span><span className={`status ${r.status === 'approved' ? 'active' : r.status}`}>{SPONSOR_STATUS[r.status]}</span></li>)}</ul>
      )}
      {free.length > 0 && (
        <form className="row" onSubmit={(e) => { e.preventDefault(); run(async () => { await api('/kitchen/sponsored', { method: 'POST', body: { week } }); setWeek(''); await reload(); }); }}>
          <label className="field">
            <span>Week</span>
            <select name="week" value={week} onChange={(e) => setWeek(e.target.value)} required>
              <option value="">Choose a week</option>
              {free.map((w) => <option key={w} value={w}>{weekText(w)}</option>)}
            </select>
          </label>
          <button className="button secondary" disabled={busy || !week}>Ask to be featured</button>
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
