import { startTransition, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import Addresses from '../Addresses.jsx';
import { api } from '../api.js';
import { Field } from '../AuthForm.jsx';
import { Bill, Checkbox, INSTRUCTIONS, allergensIn, clock, dayOf } from '../Bits.jsx';
import { useAuth } from '../auth.jsx';
import { choicesText, lineKey, toOrder, useBill, useCart } from '../cart.jsx';
import Heading from '../Heading.jsx';
import { usePlace } from '../place.jsx';
import { useLoad } from '../hooks.js';
import { translate as t } from '../lang.jsx';
import { rememberTip, usualTip } from '../recent.js';

export const newRequestId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

const TIPS = [0, 20, 30, 50, 100];

/** Delivery now, or at a half-hour the server offers. `value` is null for now. `mustBook` while the restaurant is outside its hours. */
function DeliveryTime({ slots, value, onChange, mustBook, why = 'The restaurant is closed now, so choose a time' }) {
  const [wanted, setWanted] = useState(false);
  const open = () => { setWanted(true); onChange(slots?.[0] ?? null); };
  // The bill's times depend on the address, since a longer ride means the kitchen starts earlier. Keep the choice valid.
  useEffect(() => {
    if (!slots) return;
    if (value ? !slots.includes(value) : mustBook) onChange(slots[0] ?? null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slots, mustBook]);
  const error = slots?.length === 0 && (mustBook || wanted) ? 'No delivery times are left to book here.' : '';
  const days = [...new Set((slots ?? []).map(dayOf))];
  return (
    <>
      <ul className="options">
        {!mustBook && <li><label><input type="radio" name="when" checked={!value} onChange={() => onChange(null)} /><strong>{t('As soon as possible')}</strong></label></li>}
        <li><label><input type="radio" name="when" checked={Boolean(value)} onChange={open} /><span><strong>{t('Schedule for later')}</strong><br />{mustBook ? why : 'You can cancel until the restaurant starts'}</span></label></li>
      </ul>
      {error && <p className="error" role="alert">{error}</p>}
      {value && (
        <div className="pair">
          <label className="field"><span>Day</span>
            <select value={dayOf(value)} onChange={(e) => onChange(slots.find((slot) => dayOf(slot) === e.target.value))}>{days.map((day) => <option key={day}>{day}</option>)}</select>
          </label>
          <label className="field"><span>Time</span>
            <select value={value} onChange={(e) => onChange(e.target.value)}>{slots.filter((slot) => dayOf(slot) === dayOf(value)).map((slot) => <option key={slot} value={slot}>{clock(slot)}</option>)}</select>
          </label>
        </div>
      )}
    </>
  );
}

/** A heads-up, not a block, when this order takes the customer past their monthly budget. */
function OverBudget({ spend }) {
  const { data } = useLoad('/account/budget');
  if (!data?.budget || data.spent + spend <= data.budget) return null;
  const over = data.spent + spend - data.budget;
  return (
    <p className="budget-warning" role="status">
      {data.spent >= data.budget ? `You are already over your ₹${data.budget.toLocaleString('en-IN')} budget for ${data.month}.` : `This order takes you ₹${over.toLocaleString('en-IN')} over your ₹${data.budget.toLocaleString('en-IN')} budget for ${data.month}.`} <Link to="/account">Change budget</Link>
    </p>
  );
}

export default function Checkout() {
  const { cart, clear } = useCart();
  const { chosenId, choose } = usePlace();
  const [addressId, setAddressId] = useState(null);
  // The home page and cart then use the same address.
  const select = (id) => { setAddressId(id); if (id) choose({ addressId: id }); };
  const [usual] = useState(() => usualTip(TIPS));
  const [tip, setTip] = useState(usual);
  const [scheduledFor, setScheduledFor] = useState(null);
  const [useWallet, setUseWallet] = useState(false);
  // Takeaway: the customer collects the food, so there is no address, tip or delivery instructions.
  const [pickup, setPickup] = useState(false);
  const { bill, lastBill, error: billError, reload } = useBill(cart, pickup ? null : addressId, pickup ? 0 : tip, useWallet, scheduledFor, pickup);
  const navigate = useNavigate();
  // Stays the same across retries, so a lost response cannot lead to two orders.
  const [requestId] = useState(newRequestId);
  const [paymentMethod, setPaymentMethod] = useState('cod');
  const [note, setNote] = useState('');
  const [noCutlery, setNoCutlery] = useState(false);
  const [instructions, setInstructions] = useState([]);
  const [recipient, setRecipient] = useState(null);
  const toggleInstruction = (key) => setInstructions((list) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key]));
  const payInCash = () => { setPaymentMethod('cod'); setInstructions((list) => list.filter((k) => k !== 'door')); };
  const [options, setOptions] = useState(null);
  // If this fails, ordering still works; only the description of online payment is missing.
  useEffect(() => {
    api('/orders/payment-options').then((o) => { setOptions(o); if (!o.cod) setPaymentMethod('online'); }).catch(() => {});
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { user } = useAuth();
  const [allergyOk, setAllergyOk] = useState(false);

  if (!cart.items.length) {
    return <div className="notice"><Heading>{t('Your cart is empty')}</Heading><Link className="button" to="/">{t('Browse restaurants')}</Link></div>;
  }

  // Dishes in the bill with an allergen this customer avoids. The bill's tags come from the menu now, not from when the cart was filled.
  const risky = (lastBill?.lines ?? []).filter((l) => allergensIn(l.tags, user?.allergies).length > 0);

  async function placeOrder() {
    setBusy(true);
    setError('');
    try {
      const { id } = await api('/orders', {
        method: 'POST',
        body: { ...toOrder(cart), ...(pickup ? { pickup: true } : { addressId, tip, instructions, recipient: recipient ?? undefined }), paymentMethod, note, noCutlery, scheduledFor, useWallet, requestId, total: bill.total },
      });
      if (!pickup) rememberTip(tip);
      // Together, so the empty cart is never shown before the order page.
      startTransition(() => {
        navigate(`/orders/${id}`, { replace: true, state: { ordered: true } });
        clear();
      });
    } catch (err) {
      setError(err.message);
      setBusy(false);
      reload();
    }
  }

  const needsCart = bill && (!bill.restaurant.taking_orders || bill.unavailable.length > 0 || bill.coupon_error);
  return (
    <>
      <Heading>{t('Checkout')}</Heading>
      <div className="split">
        <div>
          <div className="filters" role="group" aria-label={t('How you get your food')}>
            <button className="chip" aria-pressed={!pickup} onClick={() => setPickup(false)}>{t('Delivery')}</button>
            <button className="chip" aria-pressed={pickup} onClick={() => { setPickup(true); setInstructions([]); }}>{t('Pick up myself')}</button>
          </div>
          {pickup ? (
            <section className="step">
              <h2>{t('Pick up from')} {cart.restaurantName}</h2>
              <p>No delivery fee. When the food is ready, show the 4-digit code from your order page at the counter. The address and directions are on the order page.</p>
            </section>
          ) : <>
          <section className="step">
            <h2>{t('Deliver to')}</h2>
            <Addresses selectedId={addressId} preferredId={chosenId} onSelect={select} onPinMoved={reload} />
          </section>
          <section className="step">
            <h2 id="instructions">{t('Delivery instructions')}</h2>
            <div className="filters" role="group" aria-labelledby="instructions">
              {Object.entries(INSTRUCTIONS).map(([key, label]) => (
                <button key={key} className="chip" aria-pressed={instructions.includes(key)} disabled={key === 'door' && paymentMethod === 'cod' && lastBill?.total !== 0} onClick={() => toggleInstruction(key)}>{label}</button>
              ))}
            </div>
            {paymentMethod === 'cod' && lastBill?.total !== 0 && <p className="hint">Pay online to have the food left at the door.</p>}
            <Checkbox label="This order is for someone else" checked={Boolean(recipient)} onChange={(e) => setRecipient(e.target.checked ? { name: '', phone: '' } : null)} />
            {recipient && (
              <div className="pair">
                <Field label="Their name" value={recipient.name} maxLength={60} autoComplete="off" onChange={(e) => setRecipient({ ...recipient, name: e.target.value })} />
                <Field label="Their mobile number" type="tel" inputMode="numeric" maxLength={10} value={recipient.phone} autoComplete="off" hint="The agent calls them, and you share the delivery code with them" onChange={(e) => setRecipient({ ...recipient, phone: e.target.value })} />
              </div>
            )}
          </section>
          </>}
          <section className="step">
            <h2>{t('When')}</h2>
            <DeliveryTime slots={lastBill?.restaurant.slots} value={scheduledFor} onChange={setScheduledFor} mustBook={lastBill ? !lastBill.restaurant.is_open || Boolean(lastBill.large_order) : false} why={lastBill?.large_order ?? undefined} />
          </section>
          {!pickup && (
            <section className="step">
              <h2 id="tip">{t('Tip your delivery agent')}</h2>
              <div className="filters" role="group" aria-labelledby="tip">
                {TIPS.map((amount) => <button key={amount} className="chip" aria-pressed={tip === amount} onClick={() => setTip(amount)}>{amount ? `₹${amount}` : t('No tip')}</button>)}
              </div>
              {usual > 0 && tip === usual && <p><small>{t('The same as your last tip. Change it any time.')}</small></p>}
            </section>
          )}
          <section className="step">
            <h2>{t('Pay with')}</h2>
            {lastBill?.wallet_balance > 0 && <Checkbox label={`Use my wallet (₹${lastBill.wallet_balance})`} checked={useWallet} onChange={(e) => setUseWallet(e.target.checked)} />}
            {lastBill?.wallet_used > 0 && lastBill.total === 0 ? <p role="status">Your wallet covers this order.</p> : <ul className="options">
              <li><label><input type="radio" name="payment" checked={paymentMethod === 'cod'} disabled={options?.cod === false} onChange={payInCash} /><span><strong>{pickup ? t('Pay at the counter') : t('Cash on delivery')}</strong><br />{options?.cod === false ? 'Turned off for your account, because cash orders were refused at the door' : pickup ? 'Pay the restaurant when you collect your food' : 'Pay the delivery agent when your food arrives'}</span></label></li>
              <li><label><input type="radio" name="payment" checked={paymentMethod === 'online'} onChange={() => setPaymentMethod('online')} /><span><strong>Pay online{options?.online === 'demo' && ' (demo)'}</strong><br />{options && (options.online === 'demo' ? 'No card is needed and no money is taken' : `UPI, card or net banking with Razorpay${options.isTest ? '. Test mode, so no money is taken' : ''}`)}</span></label></li>
            </ul>}
          </section>
          <section className="step">
            <label className="field">
              <span>Note for the restaurant or delivery agent (optional)</span>
              <textarea rows="2" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            <Checkbox label={t("Don't send cutlery")} checked={noCutlery} onChange={(e) => setNoCutlery(e.target.checked)} />
            <p className="hint">{t('Help cut plastic waste. The restaurant will leave out spoons, forks and napkins.')}</p>
          </section>
        </div>
        <aside className="panel">
          <h2>{cart.restaurantName}</h2>
          <ul className="summary">{cart.items.map((item) => <li key={lineKey(item)}>{item.quantity} × {item.name}{choicesText(item) && ` (${choicesText(item)})`}{item.note?.trim() && <><br /><small>{t('Note')}: {item.note.trim()}</small></>}</li>)}</ul>
          {lastBill ? <Bill bill={lastBill} /> : !billError && <p role="status">Working out your bill…</p>}
          {(error || billError) && <p className="error" role="alert">{error || billError}</p>}
          {needsCart && <p>Something in your cart needs attention. <Link to="/cart">Review cart</Link></p>}
          {bill?.min_order_short > 0 && <p className="error" role="alert">{bill.restaurant.name} delivers orders from ₹{bill.restaurant.min_order}. <Link to="/cart">Add ₹{bill.min_order_short} more</Link>, or pick it up yourself.</p>}
          {risky.length > 0 && (
            <div className="allergy-warning box" role="alert">
              <p><strong>{t('Check before ordering')}</strong></p>
              <ul>{risky.map((l) => <li key={l.index}>{t('{name} contains {list}', { name: l.name, list: allergensIn(l.tags, user?.allergies).map((a) => t(a)).join(', ') })}</li>)}</ul>
              <Checkbox label={t('I know, and want to order it anyway')} checked={allergyOk} onChange={(e) => setAllergyOk(e.target.checked)} />
            </div>
          )}
          {bill && <OverBudget spend={bill.total + bill.wallet_used} />}
          {!addressId && !pickup && <p>Save a delivery address to continue.</p>}
          <button className="button wide" disabled={busy || !bill || (!addressId && !pickup) || Boolean(needsCart) || bill.min_order_short > 0 || (risky.length > 0 && !allergyOk)} onClick={placeOrder}>
            {busy ? 'Placing order…' : `${t('Place order')}${bill ? ` · ₹${bill.total}` : ''}`}
          </button>
        </aside>
      </div>
    </>
  );
}
