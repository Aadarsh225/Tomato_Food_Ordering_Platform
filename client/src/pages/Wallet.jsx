import { BadgePercent, Bike, Crown } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { formatTime } from '../Bits.jsx';
import DemoPay from '../DemoPay.jsx';
import Heading from '../Heading.jsx';
import { useAction, useLoad } from '../hooks.js';

const AMOUNTS = [100, 200, 500, 1000];
const kinds = {
  added: 'Money added', order: 'Paid for an order', refund: 'Refund', support: 'Refund from support', gold: 'Tomato Gold',
  welcome: 'Welcome reward', invite: 'A friend you invited ordered', gift_sent: 'Gift card you sent', gift: 'Gift card added', tip: 'Tip after delivery', dining: 'Dining bill paid', late: 'Late delivery credit', split_sent: 'Your share of a group order', split: 'A friend paid their group order share',
};
const longDate = (value) => new Date(value).toLocaleDateString('en-IN', { dateStyle: 'long' });

function Loading({ title, error }) {
  return <><Heading>{title}</Heading>{error ? <p className="error" role="alert">{error}</p> : <p role="status">Loading…</p>}</>;
}

function Invite({ invite }) {
  const link = `${location.origin}/signup?invite=${invite.code}`;
  const [copied, setCopied] = useState('');
  const copy = () => navigator.clipboard.writeText(link).then(() => setCopied('Link copied'), () => setCopied('Select the link and copy it'));
  return (
    <section className="step">
      <h2>Invite a friend</h2>
      <p>You both get ₹{invite.reward} in your wallets when their first order is delivered.</p>
      <p className="invite-link">{link}</p>
      <div className="row actions"><button className="button secondary" onClick={copy}>Copy link</button></div>
      <p role="status">{copied}</p>
      {invite.friends > 0 && <p>{invite.friends} {invite.friends === 1 ? 'friend has' : 'friends have'} ordered. You earned ₹{invite.earned}.</p>}
    </section>
  );
}

export function Wallet() {
  const { data: w, error, reload } = useLoad('/wallet');
  const [amount, setAmount] = useState(AMOUNTS[1]);
  const [paying, setPaying] = useState(false);
  if (!w) return <Loading title="Wallet" error={error} />;
  const add = async () => {
    await api('/wallet/add', { method: 'POST', body: { amount } });
    await reload();
    setPaying(false);
  };
  return (
    <>
      <Heading>Wallet</Heading>
      <div className="split">
        <div>
          <p className="balance"><strong>₹{w.balance}</strong> to spend on any order. Choose “Use my wallet” at checkout.</p>
          <section className="step">
            <h2>Add money</h2>
            {w.can_pay_demo ? (
              <>
                <div className="filters" role="group" aria-label="Amount">
                  {AMOUNTS.map((a) => <button key={a} className="chip" aria-pressed={a === amount} onClick={() => setAmount(a)}>₹{a}</button>)}
                </div>
                <button className="button" onClick={() => setPaying(true)}>Add ₹{amount} (demo)</button>
              </>
            ) : <p>Money cannot be added yet. Refunds and rewards still arrive here.</p>}
          </section>
          <p><Link to="/gift-cards">Send a gift card, or add one you received</Link></p>
          <Invite invite={w.invite} />
        </div>
        <section>
          <h2>History</h2>
          {w.entries.length === 0 && <p>Refunds, rewards and payments will be listed here.</p>}
          <ul className="lines">
            {w.entries.map((e) => (
              <li key={e.id}>
                <span className="grow">
                  {kinds[e.kind]}{e.order_id && ['order', 'refund', 'support', 'tip', 'late'].includes(e.kind) && <>, <Link to={`/orders/${e.order_id}`}>order #{e.order_id}</Link></>}<br />
                  <small>{formatTime(e.created_at)}</small>
                </span>
                <span className={e.amount > 0 ? 'amount plus' : 'amount'}>{e.amount > 0 ? '+' : '−'}₹{Math.abs(e.amount)}</span>
              </li>
            ))}
          </ul>
          {w.entries.length === 50 && <p>Showing the latest 50. The statement has them all.</p>}
          {w.entries.length > 0 && <p><a href="/api/wallet/statement" download>Download statement</a> <small>(a spreadsheet file with every entry and your balance after each)</small></p>}
        </section>
      </div>
      {paying && <DemoPay amount={amount} what="Added to your Tomato wallet" onPay={add} onClose={() => setPaying(false)} />}
    </>
  );
}

export function Gold() {
  const { data: w, error, reload } = useLoad('/wallet');
  const [paying, setPaying] = useState(false);
  const action = useAction();
  if (!w) return <Loading title="Tomato Gold" error={error} />;
  const { gold } = w;
  const join = async (from) => {
    await api('/wallet/gold', { method: 'POST', body: { from } });
    await reload();
    setPaying(false);
  };
  const verb = gold.until ? 'Renew' : 'Join';
  return (
    <>
      <Heading>Tomato Gold</Heading>
      <div className="gold-card">
        <p className="gold-status"><Crown size={22} aria-hidden /> {gold.until ? `You are a member until ${longDate(gold.until)}` : `₹${gold.price} for ${gold.days} days`}</p>
        <ul>
          <li><Bike size={20} aria-hidden /> Free delivery on orders from ₹{gold.free_delivery_from}</li>
          <li><BadgePercent size={20} aria-hidden /> Extra {gold.percent}% off your food, up to ₹{gold.max_discount}, on top of coupons</li>
        </ul>
        {(gold.until || gold.saved > 0) && <p>Saved so far: <strong>₹{gold.saved}</strong></p>}
      </div>
      {action.error && <p className="error" role="alert">{action.error}</p>}
      {gold.can_join && (
        <div className="row actions">
          {w.balance >= gold.price && <button className="button" disabled={action.busy} onClick={() => action.run(() => join('wallet'))}>{verb} with ₹{gold.price} from your wallet</button>}
          {w.can_pay_demo && <button className={w.balance >= gold.price ? 'button secondary' : 'button'} onClick={() => setPaying(true)}>{verb} for ₹{gold.price} (demo)</button>}
          {!w.can_pay_demo && w.balance < gold.price && <p>You need ₹{gold.price} in your <Link to="/wallet">wallet</Link> to {verb.toLowerCase()}.</p>}
        </div>
      )}
      {!gold.can_join && <p>You can renew in the last two weeks.</p>}
      {paying && <DemoPay amount={gold.price} what={`Tomato Gold for ${gold.days} days`} onPay={() => join('demo')} onClose={() => setPaying(false)} />}
    </>
  );
}
