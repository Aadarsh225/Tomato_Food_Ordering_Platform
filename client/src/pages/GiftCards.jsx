import { Gift } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { formatTime } from '../Bits.jsx';
import DemoPay from '../DemoPay.jsx';
import Heading from '../Heading.jsx';
import { useAction, useLoad } from '../hooks.js';

const AMOUNTS = [250, 500, 1000, 2000, 5000];
const EMPTY = { amount: 500, gold: false, recipientName: '', recipientEmail: '', message: '' };

function Redeem({ onDone }) {
  const [code, setCode] = useState('');
  const [added, setAdded] = useState(null);
  const { busy, error, run } = useAction();
  const submit = (event) => {
    event.preventDefault();
    setAdded(null);
    run(async () => {
      setAdded(await api('/wallet/gift-cards/redeem', { method: 'POST', body: { code } }));
      setCode('');
      onDone();
    });
  };
  return (
    <form className="step gift-form" onSubmit={submit}>
      <h2>Add a gift card to your wallet</h2>
      <label className="field"><span>Gift card code</span>
        <input value={code} required maxLength={20} autoComplete="off" spellCheck={false} placeholder="ABCD-EFGH-JKMN" onChange={(e) => setCode(e.target.value)} />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      {added && <p className="success" role="status">{added.gold_days ? <>{added.gold_days} days of <Link to="/gold">Tomato Gold</Link> added to your account.</> : <>₹{added.amount} added to your <Link to="/wallet">wallet</Link>.</>}</p>}
      <button className="button" disabled={busy}>{busy ? 'Checking…' : 'Add to wallet'}</button>
    </form>
  );
}

function Buy({ balance, gold, canPayDemo, canEmail, onDone }) {
  const [form, setForm] = useState(EMPTY);
  const [paying, setPaying] = useState(false);
  const [bought, setBought] = useState(null);
  const { busy, error, run } = useAction();
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const cost = form.gold ? gold.price : form.amount;
  const buy = async (from) => {
    const result = await api('/wallet/gift-cards', { method: 'POST', body: { ...form, from } });
    setBought({ ...form, ...result });
    setForm(EMPTY);
    setPaying(false);
    onDone();
  };
  // The browser checks the fields first; the button that was pressed says how to pay.
  const submit = (event) => {
    event.preventDefault();
    if (event.nativeEvent.submitter?.value === 'wallet') run(() => buy('wallet'));
    else setPaying(true);
  };
  if (bought) {
    return (
      <section className="step gift-done" role="status">
        <h2>Your gift card is ready</h2>
        <p className="gift-code">{bought.code}</p>
        <p>
          {bought.gold ? `${gold.days} days of Tomato Gold` : `₹${bought.amount}`} for {bought.recipientName}. {bought.emailed
            ? `We emailed the code to ${bought.recipientEmail}.`
            : `Share this code with ${bought.recipientName.split(' ')[0]}. They add it in Wallet, under Gift cards.`}
        </p>
        <button className="button secondary" onClick={() => setBought(null)}>Send another</button>
      </section>
    );
  }
  return (
    <>
    <form className="step gift-form" onSubmit={submit}>
      <h2>Send a gift card</h2>
      <div className="filters" role="group" aria-label="Amount">
        {AMOUNTS.map((a) => <button type="button" key={a} className="chip" aria-pressed={!form.gold && a === form.amount} onClick={() => setForm({ ...form, amount: a, gold: false })}>₹{a}</button>)}
        <button type="button" className="chip" aria-pressed={form.gold} onClick={() => setForm({ ...form, gold: true })}>Tomato Gold, {gold.days} days</button>
      </div>
      {form.gold && <p className="gift-gold-note">Free delivery from ₹{gold.free_delivery_from} and money off their orders for {gold.days} days, on top of any Gold they have. ₹{gold.price}.</p>}
      <label className="field"><span>Their name</span><input value={form.recipientName} required minLength={2} maxLength={60} onChange={set('recipientName')} /></label>
      <label className="field"><span>Their email (optional)</span>
        <input type="email" value={form.recipientEmail} maxLength={200} onChange={set('recipientEmail')} />
        <small>{canEmail ? 'We email them the code. You also see it here.' : 'Tomato cannot send emails yet, so you will share the code yourself.'}</small>
      </label>
      <label className="field"><span>Message (optional)</span><textarea value={form.message} maxLength={200} rows={2} placeholder="Happy birthday!" onChange={set('message')} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row actions">
        {balance >= cost && <button className="button" name="pay" value="wallet" disabled={busy}>Pay ₹{cost} from your wallet</button>}
        {canPayDemo && <button className={balance >= cost ? 'button secondary' : 'button'} name="pay" value="demo" disabled={busy}>Pay ₹{cost} (demo)</button>}
      </div>
      {!canPayDemo && balance < cost && <p>You need ₹{cost} in your <Link to="/wallet">wallet</Link> to send this card.</p>}
    </form>
    {/* Outside the form, so the payment window's buttons do not submit it. */}
    {paying && <DemoPay amount={cost} what={`${form.gold ? 'Tomato Gold' : 'Gift card'} for ${form.recipientName}`} onPay={() => buy('demo')} onClose={() => setPaying(false)} />}
    </>
  );
}

export default function GiftCards() {
  const { data: g, error, reload } = useLoad('/wallet/gift-cards');
  const { data: w, reload: reloadWallet } = useLoad('/wallet');
  const refresh = () => { reload(); reloadWallet(); };
  if (!g || !w) return <><Heading>Gift cards</Heading>{error ? <p className="error" role="alert">{error}</p> : <p role="status">Loading…</p>}</>;
  return (
    <>
      <Heading>Gift cards</Heading>
      <p className="gift-intro"><Gift size={20} aria-hidden /> Send food as a gift. The card goes into their Tomato wallet. Your wallet has <strong>₹{w.balance}</strong>.</p>
      <div className="split">
        <div>
          <Buy balance={w.balance} gold={g.gold} canPayDemo={g.can_pay_demo} canEmail={g.can_email} onDone={refresh} />
          <Redeem onDone={refresh} />
        </div>
        <section className="gift-lists">
          <h2>Sent</h2>
          {g.sent.length === 0 && <p>Gift cards you send are listed here, with their codes.</p>}
          <ul className="lines">
            {g.sent.map((c) => (
              <li key={c.id}>
                <span className="grow">
                  To {c.recipient_name}{c.recipient_email && ` (${c.recipient_email})`}{c.message && `: “${c.message}”`}<br />
                  <small>{formatTime(c.created_at)}. {c.redeemed_at ? `${c.gold_days ? 'Used' : 'Added to their wallet'} on ${formatTime(c.redeemed_at)}` : <>Not used yet. Code <strong className="code-text">{c.code}</strong></>}</small>
                </span>
                <span className="amount">{c.gold_days ? `Gold, ₹${c.amount}` : `₹${c.amount}`}</span>
              </li>
            ))}
          </ul>
          <h2>Received</h2>
          {g.received.length === 0 && <p>Gift cards you add to your wallet are listed here.</p>}
          <ul className="lines">
            {g.received.map((c) => (
              <li key={c.id}>
                <span className="grow">From {c.sender_name}{c.message && `: “${c.message}”`}<br /><small>Added on {formatTime(c.redeemed_at)}</small></span>
                <span className="amount plus">{c.gold_days ? `+${c.gold_days} days of Gold` : `+₹${c.amount}`}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
