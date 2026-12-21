import { useState } from 'react';
import { api } from '../api.js';
import { Field } from '../AuthForm.jsx';
import Heading from '../Heading.jsx';
import { useAction, useLoad } from '../hooks.js';
import PhotoInput from '../PhotoInput.jsx';

const indiaToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const shift = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

const REPORTS = [
  ['orders', 'Orders', 'Every order placed on these days, with its bill, payment and agent. Names only, no phone numbers or addresses.'],
  ['payouts', 'Restaurant payouts', 'What each restaurant is owed for orders delivered and dining bills paid on these days.'],
  ['ontime', 'On-time deliveries', 'How many deliveries each restaurant and agent finished on these days, and how many arrived more than 10 minutes after the promised time.'],
  ['agents', 'Agent earnings', 'Each agent’s deliveries, pay, goal bonuses and cash collected on these days.'],
];

/** Spreadsheets for a range of days, downloaded straight from the server. */
export function AdminReports() {
  const [to, setTo] = useState(indiaToday);
  const [from, setFrom] = useState(() => shift(indiaToday(), -6));
  const valid = from && to && from <= to && Date.parse(to) - Date.parse(from) < 366 * 86_400_000;
  return (
    <>
      <Heading>Reports</Heading>
      <div className="pair report-range">
        <label className="field"><span>From</span><input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="field"><span>To</span><input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      {!valid && <p className="error" role="alert">Choose a start date on or before the end date, up to a year apart.</p>}
      <ul className="reports">
        {REPORTS.map(([kind, title, about]) => (
          <li key={kind}>
            <h2>{title}</h2>
            <p>{about}</p>
            {valid
              ? <a className="button secondary" href={`/api/admin/reports/${kind}?from=${from}&to=${to}`} download>Download CSV</a>
              : <button className="button secondary" disabled>Download CSV</button>}
          </li>
        ))}
      </ul>
      <p><small>Days are in India time. The files open in Excel, Google Sheets or Numbers.</small></p>
    </>
  );
}

function BannerForm({ banner, onSave, onClose }) {
  const { busy, error, run } = useAction();
  const [uploading, setUploading] = useState(false);
  const save = (event) => {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    run(() => onSave(Object.fromEntries(['title', 'subtitle', 'link', 'image', 'starts_on', 'ends_on'].map((k) => [k, f.get(k)]))));
  };
  return (
    <form className="edit-form" onSubmit={save}>
      <Field label="Title" name="title" minLength={3} maxLength={60} defaultValue={banner?.title} />
      <label className="field"><span>Subtitle (optional)</span><input name="subtitle" maxLength={120} defaultValue={banner?.subtitle} /></label>
      <Field label="Opens this page" name="link" maxLength={200} pattern="/.*" placeholder="/collections/biryani" defaultValue={banner?.link} hint="A page on Tomato, such as /gift-cards, /gold or /restaurants/2" />
      <PhotoInput uploadTo="/admin/photos" initial={banner?.image} required onBusy={setUploading} />
      <div className="pair">
        <Field label="First day" name="starts_on" type="date" defaultValue={banner?.starts_on ?? indiaToday()} />
        <Field label="Last day" name="ends_on" type="date" defaultValue={banner?.ends_on ?? shift(indiaToday(), 7)} />
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row">
        <button className="button" disabled={busy || uploading}>{banner ? 'Save banner' : 'Add banner'}</button>
        <button type="button" className="link" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

const bannerState = (b) => (b.is_live ? ['active', 'Showing'] : b.starts_on > indiaToday() ? ['pending', 'Scheduled'] : ['blocked', 'Ended']);

/** The banners at the top of the customer home page. */
export function AdminBanners() {
  const { data: banners, error, reload } = useLoad('/admin/banners');
  const [editing, setEditing] = useState(null);
  const action = useAction();
  const close = () => setEditing(null);
  const save = (path, method) => async (body) => { await api(path, { method, body }); await reload(); close(); };
  const remove = (b) => {
    if (window.confirm(`Delete the banner "${b.title}"?`)) action.run(() => api(`/admin/banners/${b.id}`, { method: 'DELETE' }).then(reload));
  };
  return (
    <>
      <div className="title-row"><Heading>Banners</Heading>{editing !== 'new' && <button className="button" onClick={() => setEditing('new')}>Add banner</button>}</div>
      <p>Banners show at the top of the home page for customers, from their first day to their last.</p>
      {editing === 'new' && <BannerForm onSave={save('/admin/banners', 'POST')} onClose={close} />}
      {(error || action.error) && <p className="error" role="alert">{error || action.error}</p>}
      {!banners && !error && <p role="status">Loading banners…</p>}
      {banners?.length === 0 && <p>No banners yet.</p>}
      <ul className="lines admin-list">
        {banners?.map((b) => (editing === b.id
          ? <li key={b.id}><BannerForm banner={b} onSave={save(`/admin/banners/${b.id}`, 'PUT')} onClose={close} /></li>
          : (
            <li key={b.id}>
              <img className="banner-thumb" src={b.image} alt="" width="96" height="54" />
              <span className="grow"><strong>{b.title}</strong><br /><small>{b.starts_on} to {b.ends_on}, opens {b.link}</small></span>
              <span className={`status ${bannerState(b)[0]}`}>{bannerState(b)[1]}</span>
              <span className="item-actions">
                <button className="link" aria-label={`Edit ${b.title}`} onClick={() => setEditing(b.id)}>Edit</button>
                <button className="link danger" disabled={action.busy} aria-label={`Delete ${b.title}`} onClick={() => remove(b)}>Delete</button>
              </span>
            </li>
          )))}
      </ul>
    </>
  );
}
