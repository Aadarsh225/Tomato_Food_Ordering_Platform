import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { clock, formatSlot, formatTime, instructionsText, paymentMethod, paymentState, statusLabels } from '../Bits.jsx';
import { distanceKm, formatKm } from '../geo.js';
import Heading from '../Heading.jsx';
import { useLoad } from '../hooks.js';
import { useAgentPosition, useLiveReload } from '../live.jsx';
import TrackMap from '../TrackMap.jsx';

const activeStatuses = ['placed', 'confirmed', 'preparing', 'ready', 'picked_up'];
const filters = [
  ['active', 'In progress'], ['placed', 'New'], ['confirmed', 'Confirmed'], ['preparing', 'Preparing'],
  ['ready', 'Ready'], ['picked_up', 'On the way'], ['delivered', 'Delivered'], ['cancelled', 'Cancelled'],
];
const nextStep = {
  placed: ['confirmed', 'Confirm order'],
  confirmed: ['preparing', 'Start preparing'],
  preparing: ['ready', 'Mark as ready'],
};

function AgentPicker({ order, agents, busy, onOffer }) {
  const [agentId, setAgentId] = useState('');
  const restaurant = { lat: order.restaurant_lat, lng: order.restaurant_lng };
  const free = agents.filter((a) => a.status === 'active' && !a.is_busy)
    .map((a) => ({ ...a, km: distanceKm(a, restaurant) }))
    .sort((a, b) => b.is_online - a.is_online || (a.km ?? 1e6) - (b.km ?? 1e6));
  const current = order.agent_name
    ? <>Accepted by <strong>{order.agent_name}</strong>, {order.agent_phone}</>
    : order.offered_name
      ? order.is_auto_offer
        ? <>Asking <strong>{order.offered_name}</strong>. Without an answer, it goes to the next nearest agent</>
        : <>Offered to <strong>{order.offered_name}</strong>, waiting for a reply</>
      : 'Open to all online agents';
  const offer = (event) => {
    event.preventDefault();
    const name = free.find((a) => String(a.id) === agentId)?.name;
    if (order.agent_name && !confirm(`${order.agent_name} has accepted this order. Take it away and offer it to ${name ?? 'all agents'}?`)) return;
    onOffer(agentId === 'all' ? null : Number(agentId));
    setAgentId('');
  };
  return (
    <div className="agent-picker">
      <p>{current}</p>
      {order.rejected_by.length > 0 && <p>Rejected by {order.rejected_by.join(', ')}</p>}
      {order.missed_by.length > 0 && <p>No answer from {order.missed_by.join(', ')}</p>}
      <form className="row" onSubmit={offer}>
        <select required aria-label={`Delivery agent for order ${order.id}`} value={agentId} onChange={(e) => setAgentId(e.target.value)}>
          <option value="" disabled>{free.length ? 'Choose an agent' : 'No free agents'}</option>
          {(order.agent_name || order.offered_name) && <option value="all">All online agents</option>}
          {free.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.is_online ? 'online' : 'offline'}{a.km !== null && `, ${formatKm(a.km)} away`})</option>)}
        </select>
        <button className="button secondary" disabled={busy || !agentId}>Offer</button>
      </form>
    </div>
  );
}

function OrderMap({ order: o }) {
  const { data: tracking, error } = useLoad(`/admin/orders/${o.id}/tracking`);
  const agent = useAgentPosition(o.id, o.agent_name, tracking?.agent);
  if (error) return <p className="error" role="alert">{error}</p>;
  if (tracking === undefined) return <p role="status">Loading map…</p>;
  if (!tracking) return <p>This order has no map, because its address or restaurant has no pin.</p>;
  return (
    <>
      <TrackMap tracking={tracking} agent={agent} />
      {!agent && <p>{o.agent_name ? `${o.agent_name} is not sharing a location yet.` : 'No agent has accepted this order yet.'}</p>}
    </>
  );
}

function CancelForm({ order, busy, onCancel, onClose }) {
  return (
    <form className="cancel-form" onSubmit={(e) => { e.preventDefault(); onCancel(new FormData(e.currentTarget).get('reason')); }}>
      <label className="field">
        <span>Why are you cancelling?</span>
        <input name="reason" required autoFocus minLength={3} maxLength={200} />
        <small>The customer will see this.{order.payment_status === 'paid' && order.gateway === 'razorpay' ? ' Their payment will be refunded.' : (order.payment_status === 'paid' || order.wallet_used > 0) && ' What they paid goes back to their wallet.'}{['preparing', 'ready'].includes(order.status) && ' The food is cooked, so customers nearby can rescue it at half price for 10 minutes.'}</small>
      </label>
      <div className="row">
        <button className="button" disabled={busy}>Cancel order</button>
        <button type="button" className="link" onClick={onClose}>Keep order</button>
      </div>
    </form>
  );
}

function OrderCard({ order: o, agents, onAction }) {
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [showMap, setShowMap] = useState(false);
  const [error, setError] = useState('');
  const step = o.is_due && nextStep[o.status];

  async function run(action, body) {
    setBusy(true);
    setError('');
    try {
      await api(`/admin/orders/${o.id}/${action}`, { method: 'POST', body });
      setCancelling(false);
    } catch (err) {
      setError(err.message);
    }
    await onAction();
    setBusy(false);
  }

  return (
    <li className="order-card">
      <div>
        <h2>#{o.id} · {o.restaurant_name}</h2>
        <p>{formatTime(o.created_at)} · ₹{o.total + o.wallet_used} · {paymentMethod(o)}{o.payment_method === 'cod' && o.wallet_used > 0 && ` (₹${o.total} in cash)`}{o.payment_method === 'online' && paymentState[o.payment_status] && `, ${paymentState[o.payment_status]}`}{o.tip > 0 && ` · includes ₹${o.tip} tip`}</p>
        {o.scheduled_for && <p className="booked">Booked for {formatSlot(o.scheduled_for)}</p>}
        <ul className="summary">{o.items.map((i) => <li key={i.id}>{i.quantity} × {i.name}{i.note && ` (note: ${i.note})`}</li>)}</ul>
        {o.note && <p>Note: {o.note}</p>}
      </div>
      <div>
        <h3>{o.customer_name}</h3>
        <p>{o.customer_phone}</p>
        {o.recipient_name && <p>For {o.recipient_name}, {o.recipient_phone}</p>}
        {o.instructions.length > 0 && <p>{instructionsText(o.instructions)}</p>}
        <p>{o.address}, {o.area}{o.distance_km !== null && `, ${formatKm(o.distance_km)} from the restaurant`}</p>
      </div>
      <div>
        <p><span className={`status ${o.status}`}>{statusLabels[o.status]}</span>{o.pickup && <> <strong>Takeaway</strong></>}</p>
        {!o.is_due && <p>Can be started from {formatSlot(o.starts_at)}.</p>}
        {o.has_kitchen_login && step && <p>The restaurant handles this order.{o.ready_by && ` Ready by ${clock(o.ready_by)}.`}</p>}
        {o.cancel_reason && <p>{o.cancel_reason}</p>}
        {['picked_up', 'delivered'].includes(o.status) && o.agent_name && <p>{o.agent_name}, {o.agent_phone}</p>}
        {!o.pickup && ['confirmed', 'preparing', 'ready'].includes(o.status) && (
          <AgentPicker order={o} agents={agents} busy={busy} onOffer={(agentId) => run('offer', { agentId })} />
        )}
        {o.status === 'picked_up' && o.code_locked && <p className="error">The agent entered too many wrong codes. Check with the customer, then mark it as delivered.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        {cancelling
          ? <CancelForm order={o} busy={busy} onCancel={(reason) => run('cancel', { reason })} onClose={() => setCancelling(false)} />
          : activeStatuses.includes(o.status) && (
            <div className="row actions">
              {step && <button className={o.has_kitchen_login ? 'button secondary' : 'button'} disabled={busy} onClick={() => run('status', { status: step[0] })}>{step[1]}</button>}
              {o.status === (o.pickup ? 'ready' : 'picked_up') && (
                <button className="button secondary" disabled={busy} onClick={() => confirm(`Mark order #${o.id} as ${o.pickup ? 'collected' : 'delivered'} without the customer’s code?`) && run('complete')}>{o.pickup ? 'Mark as collected' : 'Mark as delivered'}</button>
              )}
              {o.agent_name && <button className="link" aria-expanded={showMap} onClick={() => setShowMap(!showMap)}>{showMap ? 'Hide map' : 'Show on map'}</button>}
              <button className="link danger" disabled={busy} onClick={() => setCancelling(true)}>Cancel</button>
            </div>
          )}
      </div>
      {showMap && o.agent_name && activeStatuses.includes(o.status) && <div className="order-map"><OrderMap order={o} /></div>}
    </li>
  );
}

export default function AdminOrders() {
  const [params, setParams] = useSearchParams();
  const filter = params.get('status') ?? 'active';
  const [data, setData] = useState(null);
  const [agents, setAgents] = useState([]);
  const [error, setError] = useState('');
  const latest = useRef(0);

  const load = useCallback(async () => {
    const request = ++latest.current;
    try {
      const [orders, agentList] = await Promise.all([api(`/admin/orders?status=${encodeURIComponent(filter)}`), api('/admin/agents')]);
      if (request !== latest.current) return;
      setData({ ...orders, filter });
      setAgents(agentList);
      setError('');
    } catch (err) {
      if (request === latest.current) setError(err.message);
    }
  }, [filter]);

  useEffect(() => {
    load();
    return () => { latest.current++; };
  }, [load]);
  useLiveReload(load);

  const countOf = (key) => (key === 'active' ? activeStatuses : [key]).reduce((sum, s) => sum + (data?.counts[s] ?? 0), 0);
  const orders = data?.filter === filter ? data.orders : null;
  return (
    <>
      <Heading>Orders</Heading>
      <div className="filters" role="group" aria-label="Order status">
        {filters.map(([key, label]) => (
          <button key={key} className="chip" aria-pressed={filter === key} onClick={() => setParams(key === 'active' ? {} : { status: key })}>
            {label}{data && ` (${countOf(key)})`}
          </button>
        ))}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {!orders && !error && <p role="status">Loading orders…</p>}
      {orders?.length === 0 && <p>{filter === 'active' ? 'No orders in progress. New orders appear here on their own.' : 'No orders with this status.'}</p>}
      <ul className="order-cards">{orders?.map((o) => <OrderCard key={o.id} order={o} agents={agents} onAction={load} />)}</ul>
      {orders?.length < countOf(filter) && <p>Showing the first {orders.length} of {countOf(filter)} orders.</p>}
    </>
  );
}
