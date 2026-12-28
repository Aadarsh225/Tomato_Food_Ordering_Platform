import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { lineKey, choicesText, toOrder, useCart } from '../cart.jsx';
import Heading from '../Heading.jsx';
import { useAction, useLoad } from '../hooks.js';

// The group being chosen for in this tab, so the menu and cart can lead back to it.
const KEY = 'tomato-group';
const currentGroup = () => { try { return JSON.parse(sessionStorage.getItem(KEY)); } catch { return null; } };

/** Shown on the menu and cart while choosing dishes for a group order. */
export function GroupNote({ restaurantId }) {
  const { cart } = useCart();
  const group = currentGroup();
  if (cart.groupToken) return <p className="offer-line" role="status">Everyone's dishes from the group order. <Link to={`/group/${cart.groupToken}`}>Back to the group</Link></p>;
  if (group?.restaurantId !== restaurantId) return null;
  return <p className="offer-line" role="status">You're choosing for {group.host}'s group order. Add dishes to your cart, then <Link to={`/group/${group.token}`}>go back to the group</Link> to put them in.</p>;
}

export function StartGroup({ restaurant }) {
  const navigate = useNavigate();
  const { busy, error, run } = useAction();
  const start = () => run(async () => {
    const { token } = await api('/groups', { method: 'POST', body: { restaurantId: restaurant.id } });
    navigate(`/group/${token}`);
  });
  return <p className="book-table"><button className="link" disabled={busy} onClick={start}>Start a group order</button> <small>Friends add their own dishes, and you order them together.</small>{error && <span className="error" role="alert"> {error}</span>}</p>;
}

export default function Group() {
  const { token } = useParams();
  const navigate = useNavigate();
  const { cart, replace, clear } = useCart();
  const { data: g, error, reload } = useLoad(`/groups/${token}`);
  const { busy, error: actionError, run } = useAction();
  const [copied, setCopied] = useState('');

  useEffect(() => {
    if (!g) return;
    if (g.ordered) sessionStorage.removeItem(KEY);
    else sessionStorage.setItem(KEY, JSON.stringify({ token, restaurantId: g.restaurant.id, host: g.host.split(' ')[0] }));
  }, [g, token]);

  if (error && !g) return <div className="notice" role="alert"><Heading>Group order</Heading><p>{error}</p><Link className="button" to="/">Browse restaurants</Link></div>;
  if (!g) return <p role="status">Loading…</p>;

  const link = `${location.origin}/group/${token}`;
  const me = g.people.find((p) => p.isMe);
  const myCart = cart.restaurantId === g.restaurant.id && !cart.groupToken ? cart.items : [];
  const open = !g.locked && !g.ordered;
  const act = (action) => run(async () => { await action(); await reload(); });
  const putMine = (items) => act(() => api(`/groups/${token}/items`, { method: 'PUT', body: { items } }));
  const setLocked = (locked) => act(() => api(`/groups/${token}/locked`, { method: 'PUT', body: { locked } }));
  const copy = () => navigator.clipboard.writeText(link).then(() => setCopied('Link copied'), () => setCopied('Select the link and copy it'));

  function checkOut() {
    const items = new Map();
    for (const line of g.people.flatMap((p) => p.lines).filter((l) => !l.unavailable)) {
      const key = lineKey(line);
      items.set(key, { ...line, quantity: (items.get(key)?.quantity ?? 0) + line.quantity });
    }
    if (cart.items.length && !cart.groupToken && !confirm('This replaces the dishes in your cart with everyone\'s dishes. Continue?')) return;
    replace(g.restaurant, [...items.values()].map(({ id, name, price, is_veg, is_egg, size, addons, spice, quantity }) => ({ id, name, price, is_veg, is_egg, size, addons, spice, quantity })), token);
    navigate('/cart');
  }
  const hasDishes = g.people.some((p) => p.lines.some((l) => !l.unavailable));
  const hostFirst = g.host.split(' ')[0];
  // The host is listed first and paid the whole bill.
  const shareText = (p) => p.id === g.people[0].id ? 'Paid the bill' : p.paid ? 'Paid' : 'Not paid yet';

  return (
    <>
      <Heading>Group order from <Link to={`/restaurants/${g.restaurant.id}`}>{g.restaurant.name}</Link></Heading>
      <p>Started by {g.isHost ? 'you' : g.host}. {g.ordered ? (g.isHost ? 'You placed this order.' : `${g.host.split(' ')[0]} placed this order.`) : g.locked ? (g.isHost ? 'Closed while you check out. Nobody can change their dishes.' : `${g.host.split(' ')[0]} is checking out, so dishes cannot be changed now.`) : 'Everyone adds their own dishes, and the host orders and pays for them together.'}</p>
      {g.ordered && g.orderId && <p><Link className="button" to={`/orders/${g.orderId}`}>Track the order</Link></p>}
      {g.ordered && !g.isHost && me?.share > 0 && (me.paid
        ? <p role="status">You paid your share of ₹{me.share} to {hostFirst}.</p>
        : g.delivered
          ? <p><button className="button" disabled={busy} onClick={() => act(() => api(`/groups/${token}/pay`, { method: 'POST' }))}>Pay ₹{me.share} to {hostFirst} from my wallet</button><br /><small><Link to="/wallet">Add money to your wallet</Link> first if you need to.</small></p>
          : <p>Your share is ₹{me.share}. You can pay {hostFirst} from your wallet once the food is delivered.</p>)}

      {open && (
        <section className="share-link">
          <h2>Invite friends</h2>
          <p>Share this link. Friends log in to Tomato to add dishes. It works for one day.</p>
          <p className="row"><input aria-label="Group order link" readOnly value={link} onFocus={(e) => e.target.select()} /><button className="button secondary" onClick={copy}>Copy</button></p>
          {copied && <p role="status">{copied}</p>}
        </section>
      )}

      {open && (
        <section>
          <h2>Your dishes</h2>
          {myCart.length > 0
            ? <p><button className="button" disabled={busy} onClick={async () => { if (await putMine(toOrder(cart).items)) clear(); }}>{me?.lines.length ? 'Replace my dishes with my cart' : 'Add my cart to the group'}</button> <small>{myCart.reduce((n, i) => n + i.quantity, 0)} in your cart</small></p>
            : <p><Link to={`/restaurants/${g.restaurant.id}`}>Open the menu</Link>, add dishes to your cart, then come back here to put them in.</p>}
          {me?.lines.length > 0 && <p><button className="link danger" disabled={busy} onClick={() => putMine([])}>Take my dishes out</button></p>}
        </section>
      )}

      <section>
        <h2>Who ordered what</h2>
        <ul className="group-people">
          {g.people.map((p) => (
            <li key={p.id}>
              <p className="row"><strong>{p.isMe ? `${p.name} (you)` : p.name}</strong><span>{p.lines.length ? `₹${p.subtotal}` : 'Still choosing'}</span></p>
              {g.ordered && (p.share > 0 || p.id === g.people[0].id) && <p className="hint">{p.share > 0 ? `Share ₹${p.share} · ` : ''}{shareText(p)}</p>}
              {p.lines.length > 0 && (
                <ul>
                  {p.lines.map((l, i) => <li key={i}>{l.quantity} × {l.unavailable ? 'A dish that is no longer available' : l.name}{choicesText(l) && `, ${choicesText(l)}`}</li>)}
                </ul>
              )}
            </li>
          ))}
        </ul>
        <p><small>{g.ordered ? 'Each share is what was paid, split by what each person\'s dishes cost.' : 'At menu prices. Delivery, taxes and offers are on the host\'s bill, and split by dish cost once it is ordered.'}</small></p>
      </section>

      {g.isHost && !g.ordered && (
        <p className="row">
          {g.locked
            ? <><button className="button" onClick={checkOut} disabled={!hasDishes}>Check out</button><button className="link" disabled={busy} onClick={() => setLocked(false)}>Open the group again</button></>
            : <button className="button" disabled={busy || !hasDishes} onClick={async () => { if (await setLocked(true)) checkOut(); }}>Close the group and check out</button>}
        </p>
      )}
      {actionError && <p className="error" role="alert">{actionError}</p>}
    </>
  );
}
