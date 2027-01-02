import { useState } from 'react';
import { api } from '../api.js';
import { Field } from '../AuthForm.jsx';
import Heading from '../Heading.jsx';
import { useAction, useLoad } from '../hooks.js';

function CouponForm({ coupon, onSave, onClose }) {
  const { data: restaurants, error: loadError } = useLoad('/restaurants');
  const { busy, error, run } = useAction();
  const save = (event) => {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    run(() => onSave({
      code: f.get('code'), percent_off: Number(f.get('percent_off')), max_discount: Number(f.get('max_discount')), min_order: Number(f.get('min_order')),
      restaurant_id: Number(f.get('restaurant_id')) || null,
    }));
  };
  return (
    <form className="edit-form" onSubmit={save}>
      {!coupon && <Field label="Code" name="code" minLength={3} maxLength={20} pattern="[A-Za-z0-9]+" title="Letters and numbers only" hint="Letters and numbers, such as DIWALI30. It cannot be changed later." />}
      <Field label="Discount (%)" name="percent_off" type="number" min={1} max={100} defaultValue={coupon?.percent_off} />
      <div className="pair">
        <Field label="Maximum discount (₹)" name="max_discount" type="number" min={1} max={100000} defaultValue={coupon?.max_discount} />
        <Field label="Minimum order (₹)" name="min_order" type="number" min={0} max={100000} defaultValue={coupon?.min_order ?? 0} />
      </div>
      <label className="field">
        <span>Works at</span>
        {/* The key sets the saved choice again once the list has loaded. */}
        <select key={restaurants?.length} name="restaurant_id" defaultValue={coupon?.restaurant_id ?? ''}>
          <option value="">Every restaurant</option>
          {restaurants?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        <small>An offer for one restaurant is also shown on its card.</small>
      </label>
      {(error || loadError) && <p className="error" role="alert">{error || loadError}</p>}
      <div className="row">
        <button className="button" disabled={busy || !restaurants}>{coupon ? 'Save coupon' : 'Add coupon'}</button>
        <button type="button" className="link" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

/** Sends the coupon to customers who have not had a delivery for a while. */
function SendLapsed({ coupon, onSent, onClose }) {
  const { busy, error, run } = useAction();
  const send = (event) => {
    event.preventDefault();
    const days = Number(new FormData(event.currentTarget).get('days'));
    run(async () => { const { sent } = await api(`/admin/coupons/${coupon.code}/send-lapsed`, { method: 'POST', body: { days } }); await onSent(sent); });
  };
  return (
    <form className="send-lapsed" onSubmit={send}>
      <label className="field">
        <span>Send {coupon.code} to customers whose last order was more than</span>
        <select name="days" defaultValue="30">{[30, 60, 90].map((d) => <option key={d} value={d}>{d} days ago</option>)}</select>
      </label>
      <p><small>Each customer gets this coupon once, as a notification.</small></p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row">
        <button className="button" disabled={busy}>Send</button>
        <button type="button" className="link" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

export default function AdminCoupons() {
  const { data: coupons, error, reload } = useLoad('/admin/coupons');
  // 'new' or the code being edited
  const [editing, setEditing] = useState(null);
  const [sending, setSending] = useState(null);
  const [sentText, setSentText] = useState('');
  const action = useAction();
  const close = () => setEditing(null);
  const save = (path, method) => async (body) => { await api(path, { method, body }); await reload(); close(); };
  const setActive = (c) => action.run(async () => {
    await api(`/admin/coupons/${c.code}`, { method: 'PATCH', body: { is_active: !c.is_active } });
    await reload();
  });

  return (
    <>
      <div className="title-row"><Heading>Coupons</Heading>{editing !== 'new' && <button className="button" onClick={() => setEditing('new')}>Add coupon</button>}</div>
      {editing === 'new' && <CouponForm onSave={save('/admin/coupons', 'POST')} onClose={close} />}
      {(error || action.error) && <p className="error" role="alert">{error || action.error}</p>}
      {sentText && <p role="status">{sentText}</p>}
      {!coupons && !error && <p role="status">Loading coupons…</p>}
      {coupons?.length === 0 && <p>No coupons yet.</p>}
      <ul className="lines admin-list">
        {coupons?.map((c) => (editing === c.code
          ? <li key={c.code}><CouponForm coupon={c} onSave={save(`/admin/coupons/${c.code}`, 'PUT')} onClose={close} /></li>
          : (
            <li key={c.code}>
              <span className="grow"><strong>{c.code}</strong><br /><small>{c.description}{c.restaurant_name && ` at ${c.restaurant_name}`}. Used {c.uses} {c.uses === 1 ? 'time' : 'times'}.{c.sent > 0 && ` Sent to ${c.sent} ${c.sent === 1 ? 'customer' : 'customers'}.`}</small></span>
              <span className={c.is_active ? 'status active' : 'status blocked'}>{c.is_active ? 'On' : 'Off'}</span>
              <span className="item-actions">
                <button className="link" aria-label={`Edit ${c.code}`} onClick={() => setEditing(c.code)}>Edit</button>
                <button className="link" disabled={action.busy} aria-label={`Turn ${c.code} ${c.is_active ? 'off' : 'on'}`} onClick={() => setActive(c)}>{c.is_active ? 'Turn off' : 'Turn on'}</button>
                {c.is_active && <button className="link" aria-label={`Send ${c.code} to lapsed customers`} onClick={() => { setSentText(''); setSending(c.code); }}>Send to lapsed customers</button>}
              </span>
              {sending === c.code && <SendLapsed coupon={c} onClose={() => setSending(null)} onSent={async (n) => { setSending(null); setSentText(`${c.code} was sent to ${n} ${n === 1 ? 'customer' : 'customers'}.`); await reload(); }} />}
            </li>
          )))}
      </ul>
    </>
  );
}
