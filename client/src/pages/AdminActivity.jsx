import { useState } from 'react';
import { formatTime } from '../Bits.jsx';
import Heading from '../Heading.jsx';
import { useLoad } from '../hooks.js';

const VERBS = { POST: 'Did', PUT: 'Set', PATCH: 'Changed', DELETE: 'Deleted' };
/** "/orders/12/complete" as "Orders › #12 › complete". */
const where = (path) => path.split('/').filter(Boolean).map((part, i) => (/^\d+$/.test(part) ? `#${part}` : i === 0 ? part[0].toUpperCase() + part.slice(1) : part)).join(' › ');
const detailsText = (details) => details && Object.entries(details).map(([key, value]) => `${key}: ${typeof value === 'object' ? JSON.stringify(value) : value}`).join(', ');

/** Every change an admin made, newest first. */
export default function AdminActivity() {
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const { data: entries, error } = useLoad(`/admin/activity?q=${encodeURIComponent(q)}`);
  return (
    <>
      <Heading>Activity</Heading>
      <p>Every change an admin made, newest first. Passwords are never kept.</p>
      <form className="row activity-search" onSubmit={(e) => { e.preventDefault(); setQ(search.trim()); }}>
        <label className="field grow"><span>Find by admin name, or a page such as orders/12</span><input type="search" aria-label="Search activity" maxLength={60} value={search} onChange={(e) => setSearch(e.target.value)} /></label>
        <button className="button secondary">Search</button>
        {q && <button type="button" className="link" onClick={() => { setSearch(''); setQ(''); }}>Show all</button>}
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {!entries && !error && <p role="status">Loading…</p>}
      {entries?.length === 0 && <p>{q ? 'Nothing matches this search.' : 'No changes yet.'}</p>}
      {entries?.length > 0 && (
        <ul className="lines activity">
          {entries.map((e) => (
            <li key={e.id}>
              <span className="grow">
                <strong>{VERBS[e.method] ?? e.method} {where(e.path)}</strong>
                <br /><small>{e.admin_name ?? 'A removed admin'}, {formatTime(e.created_at)}</small>
                {e.details && Object.keys(e.details).length > 0 && <><br /><small className="details-text">{detailsText(e.details)}</small></>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
