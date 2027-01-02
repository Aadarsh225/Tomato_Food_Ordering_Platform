import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api.js';
import { CallLink, clock, formatHour, formatSlot, hoursText, nth, todayInIndia } from '../Bits.jsx';
import Heading from '../Heading.jsx';
import { useAction, useLoad, useNow } from '../hooks.js';

const COOKING_MINUTES = [10, 15, 20, 25, 30, 45, 60];
const minutesBetween = (from, to) => Math.round((new Date(to) - new Date(from)) / 60_000);

function CookingTime({ readyBy, now }) {
  if (!readyBy) return null;
  const left = minutesBetween(now, readyBy);
  if (left < 0) return <p className="late">{-left} min late</p>;
  return <p className="ready-by">{left ? `${left} min left` : 'Due now'}, ready by {clock(readyBy)}</p>;
}

function NewOrderActions({ order: o, reasons, busy, act }) {
  const [rejecting, setRejecting] = useState(false);
  const submit = (action, read) => (event) => {
    event.preventDefault();
    act(action, read(new FormData(event.currentTarget)));
  };
  if (rejecting) {
    return (
      <form className="cancel-form" onSubmit={submit('reject', (f) => ({ reason: f.get('reason') }))}>
        <label className="field">
          <span>Why are you rejecting it?</span>
          <select name="reason" required autoFocus defaultValue="">
            <option value="" disabled>Choose a reason</option>
            {reasons.map((reason) => <option key={reason}>{reason}</option>)}
          </select>
          <small>The customer will see this, and the order will be cancelled.</small>
        </label>
        <div className="row">
          <button className="button" disabled={busy}>Reject order</button>
          <button type="button" className="link" onClick={() => setRejecting(false)}>Go back</button>
        </div>
      </form>
    );
  }
  if (!o.is_due) {
    return <div className="row actions"><button className="button secondary" disabled={busy} aria-label={`Reject order ${o.id}`} onClick={() => setRejecting(true)}>Reject</button></div>;
  }
  return (
    <form className="accept-form" onSubmit={submit('accept', (f) => ({ minutes: Number(f.get('minutes')) }))}>
      <label>Cooking time{' '}
        <select name="minutes" defaultValue={20}>{COOKING_MINUTES.map((m) => <option key={m} value={m}>{m} min</option>)}</select>
      </label>
      <div className="row actions">
        <button className="button" disabled={busy} aria-label={`Accept order ${o.id}`}>Accept</button>
        {o.status === 'placed' && <button type="button" className="button secondary" disabled={busy} aria-label={`Reject order ${o.id}`} onClick={() => setRejecting(true)}>Reject</button>}
      </div>
    </form>
  );
}

// Remembered on this device only, as the printer belongs to it.
const AUTO_PRINT = 'tomato.kitchen-autoprint';
const autoPrintIsOn = () => { try { return localStorage.getItem(AUTO_PRINT) === '1'; } catch { return false; } };

/** The kitchen order ticket: what to cook, and by when. Never the customer's address or phone. Shown only when printing. */
function PrintTicket({ order: o, restaurant }) {
  // Straight inside <body>, so printing can leave out everything else.
  return createPortal(
    <div className="print-ticket">
      <p>{restaurant}</p>
      <h2>KOT #{o.id}</h2>
      <p><strong>{o.pickup ? `Takeaway for ${o.customer_name}` : `Delivery for ${o.customer_name}`}</strong></p>
      {o.scheduled_for && <p>Deliver at {formatSlot(o.scheduled_for)}</p>}
      {o.ready_by && <p>Ready by <strong>{clock(o.ready_by)}</strong></p>}
      <ul>{o.items.filter((i) => i.ran_out !== 'removed').map((i) => <li key={i.id}><strong>{i.quantity} ×</strong> {i.name}{i.note && <><br />** {i.note} **</>}</li>)}</ul>
      {o.no_cutlery && <p><strong>No cutlery</strong></p>}
      {o.note && <p>Note: {o.note}</p>}
      <p><small>Printed {clock(new Date())}</small></p>
    </div>,
    document.body,
  );
}

function Order({ order: o, reasons, now, reload, onPrint }) {
  const { busy, error, run } = useAction();
  const act = async (action, body) => {
    const done = await run(() => api(`/kitchen/orders/${o.id}/${action}`, { method: 'POST', body }));
    // Also after a failure: it usually means the order has changed.
    await reload();
    if (done && action === 'accept' && autoPrintIsOn()) onPrint(o.id);
  };
  const age = Math.max(0, minutesBetween(o.created_at, now));
  const isNew = ['placed', 'confirmed'].includes(o.status);
  return (
    <li className="job">
      <div className="job-head"><h3>#{o.id} for {o.customer_name}</h3><strong>₹{o.subtotal}</strong></div>
      <p className={o.past_orders ? 'regular' : 'first-order'}>{o.past_orders ? `${nth(o.past_orders + 1)} order from ${o.customer_name}` : `${o.customer_name}'s first order from you`}</p>
      {o.pickup && <p className="booked">Takeaway: {o.customer_name} collects it here{o.collect ? `, and pays ₹${o.collect} at the counter` : ', already paid'}</p>}
      {o.scheduled_for && <p className="booked">Deliver at {formatSlot(o.scheduled_for)}</p>}
      {!o.is_due && <p>You can start it from {formatSlot(o.starts_at)}.</p>}
      {isNew && o.is_due && !o.scheduled_for && <p>{age ? `Ordered ${age} min ago` : 'Ordered just now'}</p>}
      {o.status === 'preparing' && <CookingTime readyBy={o.ready_by} now={now} />}
      <ul className="ticket">
        {o.items.map((i) => (
          <li key={i.id}>
            {i.ran_out === 'removed' ? <s><strong>{i.quantity} ×</strong> {i.name}</s> : <><strong>{i.quantity} ×</strong> {i.name}</>}
            {i.note && <strong className="dish-note-text">Note: {i.note}</strong>}
            {i.ran_out === 'waiting' && <small> Ran out. Waiting for {o.customer_name} to answer.</small>}
            {i.ran_out === 'removed' && <small> Ran out, removed</small>}
            {!i.ran_out && o.status !== 'ready' && (
              <button className="link" disabled={busy} aria-label={`${i.name} ran out, order ${o.id}`}
                onClick={() => confirm(`Tell ${o.customer_name} that ${i.name} has run out? It will also be marked sold out on your menu.`) && act(`items/${i.id}/ran-out`)}>Ran out</button>
            )}
          </li>
        ))}
      </ul>
      {o.no_cutlery && <p className="note">No cutlery, please</p>}
      {o.note && <p className="note">Note: {o.note}</p>}
      {o.kitchen_notes.map((n) => <p key={n.at} className="sent-note">You told {o.customer_name}: {n.text}</p>)}
      {o.kitchen_notes.length < 3 && (
        // The key closes and clears the form once a note is sent.
        <details key={o.kitchen_notes.length} className="note-form">
          <summary>Send {o.customer_name} a note</summary>
          <form className="row actions" onSubmit={(e) => { e.preventDefault(); act('notes', { text: new FormData(e.currentTarget).get('text') }); }}>
            <input name="text" required minLength={3} maxLength={200} aria-label={`Note to ${o.customer_name} about order ${o.id}`} placeholder="Out of Coke, sending Sprite instead" />
            <button className="button secondary" disabled={busy}>Send</button>
          </form>
        </details>
      )}
      {!isNew && <button className="link" aria-label={`Print ticket for order ${o.id}`} onClick={() => onPrint(o.id)}>Print ticket</button>}
      {error && <p className="error" role="alert">{error}</p>}
      {isNew && <NewOrderActions order={o} reasons={reasons} busy={busy} act={act} />}
      {!isNew && !o.pickup && <p>{o.agent_name ? `${o.agent_name} will collect this order.` : 'Finding a delivery agent.'}</p>}
      {o.agent_arrived_at && o.status !== 'picked_up' && <p className="agent-waiting">{o.agent_name} is waiting at the counter, since {clock(o.agent_arrived_at)}.</p>}
      {o.pickup && o.status === 'ready' && (
        <form className="row actions" onSubmit={(e) => { e.preventDefault(); act('collected', { code: new FormData(e.currentTarget).get('code') }); }}>
          <input name="code" required inputMode="numeric" pattern="[0-9]{4}" maxLength={4} aria-label={`Pickup code for order ${o.id}`} placeholder="Customer's code" />
          <button className="button" disabled={busy} aria-label={`Hand over order ${o.id}`}>Handed over</button>
        </form>
      )}
      {o.status === 'preparing' && (
        <div className="row actions">
          <button className="button" disabled={busy} aria-label={`Food is ready for order ${o.id}`} onClick={() => act('ready')}>Food is ready</button>
          {[5, 10].map((minutes) => (
            <button key={minutes} className="button secondary" disabled={busy} aria-label={`Add ${minutes} minutes to order ${o.id}`} onClick={() => act('more-time', { minutes })}>+{minutes} min</button>
          ))}
        </div>
      )}
      {!isNew && o.agent_name && <div className="row actions"><CallLink who={o.agent_name} phone={o.agent_phone} /></div>}
    </li>
  );
}

const columns = [
  ['New', (o) => ['placed', 'confirmed'].includes(o.status) && o.is_due, 'New orders appear here on their own.'],
  ['Cooking', (o) => o.status === 'preparing', 'Orders you accept move here.'],
  ['Ready for pickup', (o) => o.status === 'ready', 'Finished orders wait here for the delivery agent, or the customer on a takeaway.'],
  // Shown only when there are some.
  ['Booked for later', (o) => !o.is_due],
];

const indiaDay = (time) => new Date(new Date(time).getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);

/** Everything today's booked orders need, added up, so the kitchen can prepare ahead. */
function PrepList({ orders }) {
  const booked = orders.filter((o) => !o.is_due && o.scheduled_for && indiaDay(o.scheduled_for) === todayInIndia());
  if (!booked.length) return null;
  const totals = new Map();
  for (const item of booked.flatMap((o) => o.items).filter((i) => i.ran_out !== 'removed')) totals.set(item.name, (totals.get(item.name) ?? 0) + item.quantity);
  return (
    <details className="prep-list">
      <summary>Prep list for today's {booked.length} booked {booked.length === 1 ? 'order' : 'orders'}</summary>
      <ul className="lines">{[...totals].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name, quantity]) => <li key={name}><span className="grow">{name}</span><strong>{quantity}</strong></li>)}</ul>
    </details>
  );
}

/** For a rush: more time on each delivery for an hour, or no new orders for half an hour. */
function BusyControls({ restaurant: r, reload }) {
  const { busy, error, run } = useAction();
  const send = (path, body) => run(async () => { await api(path, { method: 'PUT', body }); await reload(); });
  return (
    <div className="busy-controls">
      <span>Busy kitchen?</span>
      <div className="filters" role="group" aria-label="Extra delivery time">
        {[0, 10, 20].map((m) => (
          <button key={m} type="button" className="chip" aria-pressed={r.busy_minutes === m} disabled={busy} onClick={() => send('/kitchen/busy', { minutes: m })}>{m ? `+${m} min` : 'Normal time'}</button>
        ))}
      </div>
      <button className="button secondary" disabled={busy} onClick={() => send('/kitchen/pause', { paused: !r.paused_until })}>{r.paused_until ? 'Take orders again' : 'Pause new orders for 30 min'}</button>
      {r.busy_minutes > 0 && <small>Customers see {r.busy_minutes} extra minutes until {clock(r.busy_until)}.</small>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}

export default function KitchenOrders() {
  const { data, error, reload } = useLoad('/kitchen');
  const now = useNow();
  const opening = useAction();
  const [printId, setPrintId] = useState(null);
  const [autoPrint, setAutoPrint] = useState(autoPrintIsOn);
  const printing = data?.orders.find((o) => o.id === printId);
  const canPrint = Boolean(printing);
  // Once per request: the list reloads on its own, and that must not print again.
  useEffect(() => {
    if (!canPrint) return undefined;
    const done = () => setPrintId(null);
    window.addEventListener('afterprint', done);
    window.print();
    return () => window.removeEventListener('afterprint', done);
  }, [printId, canPrint]);
  const switchAutoPrint = (on) => { setAutoPrint(on); try { localStorage.setItem(AUTO_PRINT, on ? '1' : '0'); } catch { /* only for this visit */ } };
  if (!data) return <><Heading>Orders</Heading>{error ? <p className="error" role="alert">{error}</p> : <p role="status">Loading orders…</p>}</>;

  const { restaurant: r, orders, today, rejectReasons, isOwner } = data;
  const toggle = () => opening.run(async () => {
    await api('/kitchen/open', { method: 'PUT', body: { is_open: !r.is_open } });
    await reload();
  });
  return (
    <>
      <div className="title-row">
        <Heading>{r.name}</Heading>
        {isOwner && <button className={r.is_open ? 'button secondary' : 'button'} disabled={opening.busy} onClick={toggle}>{r.is_open ? 'Stop taking orders' : 'Start taking orders'}</button>}
      </div>
      <p className="earnings">
        <span className={r.is_open_now ? 'status active' : 'status blocked'}>{!r.is_open ? 'Closed. Customers cannot order'
          : r.closed_dates.includes(todayInIndia()) ? 'Closed today, as you set. Customers can book for another day'
          : r.paused_until ? `Paused until ${clock(r.paused_until)}. Customers can book for later`
            : r.is_open_now ? 'Open for orders' : `Closed until ${formatHour(r.opens_at)}. Customers can book for later`}</span>
        <span>Hours <strong>{hoursText(r)}</strong></span>
        {r.learned_kitchen
          ? <span title={`From order to pickup, over your last ${r.learned_from} delivered orders. Customers also see the riding time to their address. You set ${r.set_eta} min in all.`}>Kitchen time <strong>{r.learned_kitchen} min</strong><small> from your last {r.learned_from} orders, plus riding time</small></span>
          : <span title="As set, for a typical 3 km. Once 5 orders are delivered, your kitchen time is worked out from how long they really took, and the ride is added by each customer's distance.">Delivery time <strong>{r.set_eta} min</strong></span>}
        <span>Delivered today <strong>{today.orders}</strong></span>
        {today.sales !== undefined && <span>Food sales today <strong>₹{today.sales}</strong></span>}
      </p>
      {r.is_open && <BusyControls restaurant={r} reload={reload} />}
      <label className="checkbox auto-print"><input type="checkbox" checked={autoPrint} onChange={(e) => switchAutoPrint(e.target.checked)} /> Print a ticket when I accept an order (on this device)</label>
      {(opening.error || error) && <p className="error" role="alert">{opening.error || error}</p>}
      <PrepList orders={orders} />
      <div className="board">
        {columns.map(([title, belongs, empty]) => {
          const list = orders.filter(belongs);
          if (!list.length && !empty) return null;
          return (
            <section key={title}>
              <h2>{title}{list.length > 0 && ` (${list.length})`}</h2>
              {list.length === 0 && <p className="empty">{empty}</p>}
              <ul className="jobs">{list.map((o) => <Order key={o.id} order={o} reasons={rejectReasons} now={now} reload={reload} onPrint={setPrintId} />)}</ul>
            </section>
          );
        })}
      </div>
      {printing && <PrintTicket order={printing} restaurant={r.name} />}
    </>
  );
}
