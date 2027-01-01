import { useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Field } from '../AuthForm.jsx';
import { formatTime, nth, statusLabels, todayInIndia } from '../Bits.jsx';
import ChangePassword from '../ChangePassword.jsx';
import Heading from '../Heading.jsx';
import { useAction, useLoad } from '../hooks.js';
import MenuEditor from '../MenuEditor.jsx';
import { PhotoRow, Review } from '../Ratings.jsx';
import { TeamEditor } from './AdminTeam.jsx';

export function KitchenMenu() {
  const { data: r, error, reload } = useLoad('/kitchen/menu');
  const isOwner = !useAuth().user.restaurant_id;
  return (
    <>
      <Heading>Menu</Heading>
      {error && <p className="error" role="alert">{error}</p>}
      {!r && !error && <p role="status">Loading menu…</p>}
      {r && isOwner && <DealForm restaurant={r} reload={reload} />}
      {r && isOwner && <StampForm restaurant={r} reload={reload} />}
      {r && isOwner && <MinOrderForm restaurant={r} reload={reload} />}
      {r && isOwner && <AutoAcceptForm restaurant={r} reload={reload} />}
      {r && isOwner && <FaqForm restaurant={r} reload={reload} />}
      {r && <MenuEditor restaurant={r} base="/kitchen" addTo="/kitchen/items" comboTo="/kitchen/combos" importTo="/kitchen/menu/import" specialTo="/kitchen/special" reload={reload} canEdit={isOwner} />}
    </>
  );
}

const DEAL_KINDS = { '': 'No deal', percent: 'Percent off', flat: 'Flat amount off', free_dish: 'A free dish' };

/** The restaurant's own deal. Customers get it without a code, and it comes off the restaurant's payout. */
function DealForm({ restaurant: r, reload }) {
  const [kind, setKind] = useState(r.deal?.kind ?? '');
  const { busy, error, run } = useAction();
  const [saved, setSaved] = useState(false);
  const save = (event) => {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    const num = (name) => (f.get(name) === null ? undefined : Number(f.get(name)));
    setSaved(false);
    run(async () => {
      await api('/kitchen/deal', { method: 'PUT', body: { kind: kind || null, amount: num('amount'), max: num('max'), min: num('min'), dishId: num('dishId'), from: f.get('from') || null, until: f.get('until') || null } });
      await reload();
      setSaved(f.get('from') ? 'Your deal is saved. It comes off in its hours.' : 'Your deal is live.');
    });
  };
  const d = r.deal ?? {};
  return (
    <form className="edit-form deal-form" onSubmit={save}>
      <h2>Your deal</h2>
      <p>{r.deal ? <>Customers see <strong>{r.deal.text}</strong>{r.deal.from && (r.deal.live ? ', and it is on now' : ', and it is not on now')}. </> : 'No deal is running. '}It is taken off without a code, and comes off your payout.</p>
      <label className="field"><span>Kind of deal</span>
        <select value={kind} onChange={(e) => setKind(e.target.value)}>
          {Object.entries(DEAL_KINDS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <div className="pair">
        {kind === 'percent' && <>
          <Field label="Percent off" name="amount" type="number" min={5} max={60} required defaultValue={d.kind === kind ? d.amount : 20} />
          <Field label="Up to (₹)" name="max" type="number" min={20} max={500} required defaultValue={d.max ?? 100} />
        </>}
        {kind === 'flat' && <Field label="Amount off (₹)" name="amount" type="number" min={10} max={300} required defaultValue={d.kind === kind ? d.amount : 75} />}
        {kind === 'free_dish' && (
          <label className="field"><span>Free dish</span>
            <select name="dishId" required defaultValue={d.dish_id ?? ''}>
              <option value="" disabled>Choose a dish</option>
              {r.menu.filter((m) => m.is_available).map((m) => <option key={m.id} value={m.id}>{m.name}, ₹{m.price}</option>)}
            </select>
          </label>
        )}
        {kind && <Field label="On orders above (₹)" name="min" type="number" min={0} max={2000} required defaultValue={d.kind === kind ? d.min : 299} />}
      </div>
      {kind && (
        <div className="pair">
          <Field label="Only from" name="from" type="time" required={false} defaultValue={d.from ?? ''} hint="For your quiet hours. Leave both empty for all day" />
          <Field label="Until" name="until" type="time" required={false} defaultValue={d.until ?? ''} />
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {saved && <p role="status">{kind ? saved : 'Your deal has ended.'}</p>}
      <div className="row"><button className="button" disabled={busy}>{kind ? 'Save deal' : r.deal ? 'End deal' : 'Save'}</button></div>
    </form>
  );
}

/** The stamp card: every Nth order from the same customer gets money off, from the owner's payout. */
function StampForm({ restaurant: r, reload }) {
  const { busy, error, run } = useAction();
  const [saved, setSaved] = useState('');
  const save = (body, message) => run(async () => { await api('/kitchen/stamps', { method: 'PUT', body }); await reload(); setSaved(message); });
  const submit = (event) => {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    save({ every: Number(f.get('every')), reward: Number(f.get('reward')) }, 'Your stamp card is saved.');
  };
  return (
    <form className="edit-form stamp-form" onSubmit={submit}>
      <h2>Stamp card</h2>
      <p>{r.stamp_every ? <>Every <strong>{nth(r.stamp_every)} order</strong> from the same customer gets <strong>₹{r.stamp_reward} off</strong>. </> : 'No stamp card yet. '}It brings customers back, and the reward comes off your payout.</p>
      <div className="pair">
        <Field label="Reward on every … order" name="every" type="number" min={3} max={10} defaultValue={r.stamp_every ?? 5} hint="From the 3rd to the 10th" />
        <Field label="Reward (₹ off)" name="reward" type="number" min={20} max={500} defaultValue={r.stamp_reward ?? 100} />
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {saved && <p role="status">{saved}</p>}
      <div className="row">
        <button className="button" disabled={busy}>Save stamp card</button>
        {r.stamp_every && <button type="button" className="link danger" disabled={busy} onClick={() => save({ every: null }, 'Your stamp card has ended.')}>End stamp card</button>}
      </div>
    </form>
  );
}

/** The smallest food total the restaurant delivers. Takeaway orders have no minimum. */
function MinOrderForm({ restaurant: r, reload }) {
  const { busy, error, run } = useAction();
  const [saved, setSaved] = useState('');
  const save = (amount, message) => run(async () => { await api('/kitchen/min-order', { method: 'PUT', body: { amount } }); await reload(); setSaved(message); });
  const submit = (event) => { event.preventDefault(); save(Number(new FormData(event.currentTarget).get('amount')), 'Your minimum order is saved.'); };
  return (
    <form className="edit-form" onSubmit={submit}>
      <h2>Minimum order</h2>
      <p>{r.min_order ? <>You deliver orders with food worth <strong>₹{r.min_order}</strong> or more. </> : 'You deliver orders of any size. '}Takeaway orders have no minimum.</p>
      <Field label="Deliver orders from (₹)" name="amount" type="number" min={50} max={1000} defaultValue={r.min_order ?? 200} hint="From ₹50 to ₹1,000 of food" />
      {error && <p className="error" role="alert">{error}</p>}
      {saved && <p role="status">{saved}</p>}
      <div className="row">
        <button className="button" disabled={busy}>Save minimum order</button>
        {r.min_order && <button type="button" className="link danger" disabled={busy} onClick={() => save(null, 'You now deliver orders of any size.')}>Remove minimum</button>}
      </div>
    </form>
  );
}

/** Every order is accepted as soon as it can be started, with one cooking time. */
function AutoAcceptForm({ restaurant: r, reload }) {
  const { busy, error, run } = useAction();
  const [saved, setSaved] = useState('');
  const save = (minutes, message) => run(async () => { await api('/kitchen/auto-accept', { method: 'PUT', body: { minutes } }); await reload(); setSaved(message); });
  const submit = (event) => { event.preventDefault(); save(Number(new FormData(event.currentTarget).get('minutes')), 'New orders will be accepted for you.'); };
  return (
    <form className="edit-form" onSubmit={submit}>
      <h2>Accept orders automatically</h2>
      <p>{r.auto_accept_minutes
        ? <>Every new order is accepted for you within seconds, to be ready in <strong>{r.auto_accept_minutes} minutes</strong>. Booked orders are accepted when it is time to start them.</>
        : 'You accept or reject each order yourself.'}</p>
      <Field label="Cooking time (minutes)" name="minutes" type="number" min={5} max={90} defaultValue={r.auto_accept_minutes ?? 20} hint="From 5 to 90. You can still ask for more time on an order." />
      {error && <p className="error" role="alert">{error}</p>}
      {saved && <p role="status">{saved}</p>}
      <div className="row">
        <button className="button" disabled={busy}>{r.auto_accept_minutes ? 'Save cooking time' : 'Accept orders automatically'}</button>
        {r.auto_accept_minutes && <button type="button" className="link danger" disabled={busy} onClick={() => save(null, 'You will accept each order yourself again.')}>Turn off</button>}
      </div>
    </form>
  );
}

/** Questions customers often ask, answered once by the owner and shown on the restaurant page. */
function FaqForm({ restaurant: r, reload }) {
  const { busy, error, run } = useAction();
  const [faqs, setFaqs] = useState(r.faqs);
  const [saved, setSaved] = useState('');
  const edit = (i, part, value) => { setSaved(''); setFaqs(faqs.map((f, j) => (j === i ? { ...f, [part]: value } : f))); };
  const submit = (event) => { event.preventDefault(); run(async () => { await api('/kitchen/faqs', { method: 'PUT', body: { faqs } }); setSaved('Your questions and answers are saved.'); await reload(); }); };
  return (
    <form className="edit-form faq-form" onSubmit={submit}>
      <h2>Questions and answers</h2>
      <p>Answer what customers often ask, such as parking or whether you use onion and garlic. They show on your restaurant page.</p>
      {faqs.map((f, i) => (
        <fieldset key={i}>
          <legend>Question {i + 1}</legend>
          <Field label="Question" name={`q${i}`} value={f.q} onChange={(e) => edit(i, 'q', e.target.value)} minLength={5} maxLength={120} />
          <Field label="Answer" name={`a${i}`} value={f.a} onChange={(e) => edit(i, 'a', e.target.value)} minLength={2} maxLength={300} />
          <button type="button" className="link danger" onClick={() => { setSaved(''); setFaqs(faqs.filter((_, j) => j !== i)); }}>Remove question {i + 1}</button>
        </fieldset>
      ))}
      {faqs.length < 8 && <button type="button" className="link" onClick={() => setFaqs([...faqs, { q: '', a: '' }])}>Add a question</button>}
      {error && <p className="error" role="alert">{error}</p>}
      {saved && <p role="status">{saved}</p>}
      <div className="row"><button className="button" disabled={busy}>Save questions</button></div>
    </form>
  );
}

const firstName = (name) => name.trim().split(/\s+/)[0];

function Reply({ review: v, reload, templates }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(v.reply ?? '');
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
    <form className="reply-form" onSubmit={(e) => { e.preventDefault(); send(text); }}>
      {templates?.length > 0 && (
        <div className="saved-picks" aria-label="Use a saved reply">
          {templates.map((r) => <button type="button" key={r.id} className="chip" onClick={() => setText(r.text.replaceAll('{name}', firstName(v.customer)))}>{r.text.length > 40 ? `${r.text.slice(0, 40)}…` : r.text}</button>)}
        </div>
      )}
      <label className="field"><span>Your reply to {v.customer}</span><textarea name="reply" rows="2" required autoFocus maxLength={500} value={text} onChange={(e) => setText(e.target.value)} /><small>Anyone can see it.</small></label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row"><button className="button" disabled={busy}>Save reply</button><button type="button" className="link" onClick={() => setOpen(false)}>Cancel</button></div>
    </form>
  );
}

/** Replies the owner keeps, to answer common reviews in one tap. */
function SavedReplies({ templates, reload }) {
  const { busy, error, run } = useAction();
  const add = (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    run(async () => {
      await api('/kitchen/reply-templates', { method: 'POST', body: { text: new FormData(form).get('text') } });
      form.reset();
      await reload();
    });
  };
  const remove = (id) => run(async () => { await api(`/kitchen/reply-templates/${id}`, { method: 'DELETE' }); await reload(); });
  return (
    <details className="saved-replies">
      <summary>Saved replies ({templates.length})</summary>
      <ul className="lines">
        {templates.map((r) => <li key={r.id}><span className="grow">{r.text}</span><button className="link danger" disabled={busy} aria-label={`Delete saved reply: ${r.text}`} onClick={() => remove(r.id)}>Delete</button></li>)}
      </ul>
      {templates.length < 10 && (
        <form className="reply-form" onSubmit={add}>
          <label className="field"><span>A new saved reply</span><textarea name="text" rows="2" required minLength={3} maxLength={500} /><small>Write {'{name}'} for the customer's first name. Up to 10.</small></label>
          <button className="button secondary" disabled={busy}>Add saved reply</button>
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </details>
  );
}

export function KitchenReviews() {
  const { data: reviews, error, reload } = useLoad('/kitchen/reviews');
  const { data: templates, reload: reloadTemplates } = useLoad('/kitchen/reply-templates');
  return (
    <>
      <Heading>Reviews</Heading>
      {error && <p className="error" role="alert">{error}</p>}
      {!reviews && !error && <p role="status">Loading reviews…</p>}
      {templates && <SavedReplies templates={templates} reload={reloadTemplates} />}
      {reviews?.length === 0 && <p>Reviews appear here once customers rate their orders.</p>}
      <div className="menu"><ul>{reviews?.map((v) => <Review key={v.id} review={v} from="you"><Reply review={v} reload={reload} templates={templates} /><ReportReview review={v} reload={reload} /></Review>)}</ul></div>
      {reviews?.length === 100 && <p>Showing the latest 100 reviews.</p>}
    </>
  );
}

const REPORT_STATES = { open: 'You reported this review. Tomato will look at it.', kept: 'Tomato checked this review and kept it.' };

/** Asks Tomato to hide a review that breaks the rules, such as one about another restaurant or with abuse. */
function ReportReview({ review: v, reload }) {
  const [open, setOpen] = useState(false);
  const { busy, error, run } = useAction();
  if (v.report) return <p className="report-state">{REPORT_STATES[v.report]}</p>;
  if (!open) return <button className="link report-link" aria-label={`Report the review from ${v.customer}, order ${v.id}`} onClick={() => setOpen(true)}>Report to Tomato</button>;
  const send = (event) => {
    event.preventDefault();
    const reason = new FormData(event.currentTarget).get('reason');
    run(async () => { await api(`/kitchen/reviews/${v.id}/report`, { method: 'POST', body: { reason } }); await reload(); });
  };
  return (
    <form className="edit-form report-form" onSubmit={send}>
      <label className="field"><span>Why should Tomato hide it?</span>
        <textarea name="reason" rows={2} minLength={10} maxLength={300} required placeholder="This customer never ordered pizza from us" />
        <small>For reviews about another restaurant, abuse or personal details. A bad but honest review stays; reply to it instead.</small>
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row"><button className="button secondary" disabled={busy}>Send report</button><button type="button" className="link" onClick={() => setOpen(false)}>Cancel</button></div>
    </form>
  );
}

const COMPLAINTS = { missing: 'A dish was missing', wrong: 'A wrong dish was sent', quality: 'The food was not good' };

/** Complaints about this restaurant's dishes, which the owner can answer for Tomato support. */
export function KitchenComplaints() {
  const { data: complaints, error, reload } = useLoad('/kitchen/complaints');
  return (
    <>
      <Heading>Complaints</Heading>
      <p>When a customer says a dish was missing, wrong or not good, tell Tomato support your side before they decide on a refund. Only support reads your answer, not the customer.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {!complaints && !error && <p role="status">Loading complaints…</p>}
      {complaints?.length === 0 && <p>No complaints about your dishes. They appear here when a customer asks Tomato for help with one.</p>}
      <ul className="order-cards">{complaints?.map((c) => <Complaint key={c.id} complaint={c} reload={reload} />)}</ul>
    </>
  );
}

function Complaint({ complaint: c, reload }) {
  const [editing, setEditing] = useState(!c.answer);
  const { busy, error, run } = useAction();
  const save = (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    run(async () => {
      await api(`/kitchen/complaints/${c.id}/answer`, { method: 'POST', body: { answer: form.get('answer'), disputes: form.get('disputes') === 'yes' } });
      await reload();
      setEditing(false);
    });
  };
  return (
    <li className="request-card">
      <h3>#{c.order_id} · {COMPLAINTS[c.problem]}</h3>
      <p>From {c.customer}, {formatTime(c.created_at)} · {c.is_open ? 'Open' : c.refunded ? `Closed, ₹${c.refunded} refunded` : 'Closed'}</p>
      <ul className="summary">{c.dishes.map((d) => <li key={d.id}>{d.quantity} × {d.name}</li>)}</ul>
      {c.details && <p className="note">“{c.details}”</p>}
      <PhotoRow photos={c.photos} />
      {c.answer && !editing && <p className="kitchen-answer"><strong>{c.disputes ? 'You disagree' : 'You agree'}:</strong> {c.answer}</p>}
      {c.is_open && !editing && <button className="link" onClick={() => setEditing(true)}>Change your answer</button>}
      {c.is_open && editing && (
        <form className="reply-form" onSubmit={save}>
          <fieldset className="options">
            <legend>Your side</legend>
            <label><input type="radio" name="disputes" value="no" required defaultChecked={c.disputes === false} /> The customer is right</label>
            <label><input type="radio" name="disputes" value="yes" defaultChecked={c.disputes === true} /> We disagree</label>
          </fieldset>
          <label className="field"><span>What happened, for Tomato support</span><textarea name="answer" rows="3" required minLength={3} maxLength={500} defaultValue={c.answer ?? ''} /></label>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="row"><button className="button" disabled={busy}>Send to support</button>{c.answer && <button type="button" className="link" onClick={() => setEditing(false)}>Cancel</button>}</div>
        </form>
      )}
    </li>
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
  const isOwner = !user.restaurant_id;
  return (
    <>
      <Heading>Your account</Heading>
      <dl className="details">
        <dt>Name</dt><dd>{user.name}</dd>
        <dt>Email</dt><dd>{user.email}</dd>
        <dt>Mobile</dt><dd>{user.phone}</dd>
      </dl>
      {isOwner && <OpeningHours />}
      {isOwner && <ClosedDays />}
      <ChangePassword />
      {isOwner && (
        <section>
          <h2>Kitchen staff</h2>
          <p>Staff log in at the same page. They see orders, table bookings and past orders, and can mark dishes sold out or available. They cannot see money, change the menu, deals or hours, or add other staff.</p>
          <TeamEditor path="/kitchen/staff" empty="No staff logins yet." addTitle="Add a staff login" addLabel="Add staff" />
        </section>
      )}
      {isOwner && <StaffActivity />}
    </>
  );
}

/** Who in the kitchen did what in the last 30 days: orders, sold-out switches, busy and pause. */
function StaffActivity() {
  const { data, error } = useLoad('/kitchen/activity');
  return (
    <section className="staff-activity">
      <h2>Kitchen activity</h2>
      <p>Who accepted, rejected and readied orders, marked dishes sold out, or set the kitchen busy or paused, in the last 30 days.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {data && (data.length
        ? <ul className="lines">{data.map((a) => <li key={a.id}><span className="grow">{a.action}<br /><small>{a.by_name}{a.by_owner && ' (owner)'}</small></span><small>{formatTime(a.created_at)}</small></li>)}</ul>
        : <p>Nothing yet.</p>)}
    </section>
  );
}

const longDay = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'UTC' });

/** Days the restaurant will be closed, such as festivals. Customers cannot order or book on them. */
function ClosedDays() {
  const { data, reload } = useLoad('/kitchen');
  const { busy, error, run } = useAction();
  const [day, setDay] = useState('');
  if (!data) return null;
  const days = data.restaurant.closed_dates;
  const save = (next) => run(async () => { await api('/kitchen/closed-dates', { method: 'PUT', body: { dates: next } }); await reload(); });
  return (
    <section className="edit-form">
      <h2>Closed days</h2>
      <p>For holidays and festivals. On these days customers see that you are closed, and cannot order or book a table.</p>
      {days.length > 0
        ? <ul className="lines">{days.map((d) => <li key={d}><span className="grow">{longDay(d)}</span><button className="link danger" disabled={busy} onClick={() => save(days.filter((x) => x !== d))}>Remove</button></li>)}</ul>
        : <p>No closed days coming up.</p>}
      <form className="row closed-day" onSubmit={(e) => { e.preventDefault(); if (day) save([...days, day]).then((ok) => ok && setDay('')); }}>
        <Field label="Add a closed day" name="day" type="date" min={todayInIndia()} value={day} onChange={(e) => setDay(e.target.value)} />
        <button className="button secondary" disabled={busy || !day}>Add</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

function OpeningHours() {
  const { data, reload } = useLoad('/kitchen');
  const { busy, error, run } = useAction();
  const [saved, setSaved] = useState(false);
  if (!data) return null;
  const save = (event) => {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    setSaved(false);
    run(async () => {
      await api('/kitchen/hours', { method: 'PUT', body: { opens_at: f.get('opens_at'), closes_at: f.get('closes_at') } });
      await reload();
      setSaved(true);
    });
  };
  return (
    <form className="edit-form" onSubmit={save}>
      <h2>Opening hours</h2>
      <div className="pair">
        <Field label="Opens at" name="opens_at" type="time" defaultValue={data.restaurant.opens_at} />
        <Field label="Closes at" name="closes_at" type="time" defaultValue={data.restaurant.closes_at} />
      </div>
      <p>The same time means open all day. Outside these hours, customers can book a delivery for later.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {saved && <p role="status">Your hours are saved.</p>}
      <div className="row"><button className="button" disabled={busy}>Save hours</button></div>
    </form>
  );
}
