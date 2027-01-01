import { useState } from 'react';
import { api } from './api.js';
import { useAction, useLoad } from './hooks.js';

/** The customer's monthly food budget, with what they spent so far this month. */
export default function Budget() {
  const { data, reload, error: loadError } = useLoad('/account/budget');
  const { busy, error, run } = useAction();
  const [editing, setEditing] = useState(false);
  if (!data) return loadError ? <p className="error" role="alert">{loadError}</p> : null;
  const save = (budget) => run(async () => { await api('/account/budget', { method: 'PUT', body: { budget } }); await reload(); setEditing(false); });
  const submit = (e) => { e.preventDefault(); save(Number(new FormData(e.currentTarget).get('budget'))); };
  const share = data.budget ? Math.min(100, Math.round((data.spent / data.budget) * 100)) : 0;
  return (
    <section className="budget">
      <h2>Monthly food budget</h2>
      {data.budget && !editing ? (
        <>
          <p><strong>₹{data.spent.toLocaleString('en-IN')}</strong> of ₹{data.budget.toLocaleString('en-IN')} spent in {data.month}
            {data.spent > data.budget ? <span className="error">, ₹{(data.spent - data.budget).toLocaleString('en-IN')} over</span> : `, ₹${(data.budget - data.spent).toLocaleString('en-IN')} left`}</p>
          <div className={`budget-meter${data.spent >= data.budget * 0.8 ? ' high' : ''}`} role="meter" aria-label="Budget used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={share}><span style={{ width: `${share}%` }} /></div>
          <p className="row"><button className="link" onClick={() => setEditing(true)}>Change budget</button><button className="link danger" disabled={busy} onClick={() => save(null)}>Remove budget</button></p>
        </>
      ) : (
        <form className="row budget-form" onSubmit={submit}>
          <label className="field"><span>Spend up to (₹ a month)</span>
            <input name="budget" type="number" required min={500} max={100000} step={1} defaultValue={data.budget ?? ''} placeholder="For example, 4000" />
          </label>
          <button className="button secondary" disabled={busy}>Save budget</button>
          {editing && <button type="button" className="link" onClick={() => setEditing(false)}>Cancel</button>}
        </form>
      )}
      {!data.budget && !editing && <p className="hint">You have spent ₹{data.spent.toLocaleString('en-IN')} in {data.month}. Set a budget and we will tell you at checkout when an order takes you over it.</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
