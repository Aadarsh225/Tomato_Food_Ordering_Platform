import { useState } from 'react';
import { api } from '../api.js';
import { Field } from '../AuthForm.jsx';
import Heading from '../Heading.jsx';
import { useAction, useLoad } from '../hooks.js';

function CouponForm({ coupon, onSave, onClose }) {
  const { busy, error, run } = useAction();
  const save = (event) => {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    run(() => onSave({
      code: f.get('code'), percent_off: Number(f.get('percent_off')), max_discount: Number(f.get('max_discount')), min_order: Number(f.get('min_order')),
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
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row">
        <button className="button" disabled={busy}>{coupon ? 'Save coupon' : 'Add coupon'}</button>
        <button type="button" className="link" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

export default function AdminCoupons() {
  const { data: coupons, error, reload } = useLoad('/admin/coupons');
  // 'new' or the code being edited
  const [editing, setEditing] = useState(null);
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
      {!coupons && !error && <p role="status">Loading coupons…</p>}
      {coupons?.length === 0 && <p>No coupons yet.</p>}
      <ul className="lines admin-list">
        {coupons?.map((c) => (editing === c.code
          ? <li key={c.code}><CouponForm coupon={c} onSave={save(`/admin/coupons/${c.code}`, 'PUT')} onClose={close} /></li>
          : (
            <li key={c.code}>
              <span className="grow"><strong>{c.code}</strong><br /><small>{c.description}. Used {c.uses} {c.uses === 1 ? 'time' : 'times'}.</small></span>
              <span className={c.is_active ? 'status active' : 'status blocked'}>{c.is_active ? 'On' : 'Off'}</span>
              <span className="item-actions">
                <button className="link" aria-label={`Edit ${c.code}`} onClick={() => setEditing(c.code)}>Edit</button>
                <button className="link" disabled={action.busy} aria-label={`Turn ${c.code} ${c.is_active ? 'off' : 'on'}`} onClick={() => setActive(c)}>{c.is_active ? 'Turn off' : 'Turn on'}</button>
              </span>
            </li>
          )))}
      </ul>
    </>
  );
}
