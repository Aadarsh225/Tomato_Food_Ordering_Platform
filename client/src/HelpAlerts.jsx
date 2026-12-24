import { useState } from 'react';
import { api } from './api.js';
import { formatTime } from './Bits.jsx';
import { useAction, useLoad } from './hooks.js';

/** Where the phone was, as an OpenStreetMap link that opens on any device. */
const mapLink = (a) => `https://www.openstreetmap.org/?mlat=${a.lat}&mlon=${a.lng}#map=17/${a.lat}/${a.lng}`;

function Alert({ alert: a, reload }) {
  const [note, setNote] = useState('');
  const { busy, error, run } = useAction();
  return (
    <li>
      <p><strong>{a.agent_name} pressed the emergency button</strong> at {formatTime(a.created_at)}{a.order_id && ` during order #${a.order_id}`}.</p>
      <p className="row">
        {a.agent_phone && <a className="button" href={`tel:${a.agent_phone}`}>Call {a.agent_phone}</a>}
        {a.lat !== null ? <a className="button secondary" href={mapLink(a)} target="_blank" rel="noreferrer">See where they are</a> : <span>Their location is not known.</span>}
      </p>
      {a.sent_outside && <p><small>{a.sent_outside}</small></p>}
      <form className="row" onSubmit={(e) => { e.preventDefault(); run(async () => { await api(`/admin/alerts/${a.id}/close`, { method: 'POST', body: { note } }); await reload(); }); }}>
        <input aria-label={`What was done for ${a.agent_name}`} placeholder="What was done" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} required />
        <button className="button secondary" disabled={busy || !note.trim()}>Mark handled</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
    </li>
  );
}

/** Open emergency alerts from agents, above every admin and support page until someone handles them. */
export default function HelpAlerts() {
  const { data, reload } = useLoad('/admin/alerts');
  if (!data?.length) return null;
  return (
    <section className="help-alerts" role="alert">
      <h2>Agents who need help now</h2>
      <ul>{data.map((a) => <Alert key={a.id} alert={a} reload={reload} />)}</ul>
    </section>
  );
}
