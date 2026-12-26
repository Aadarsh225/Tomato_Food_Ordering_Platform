import { useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Field } from '../AuthForm.jsx';
import { todayInIndia } from '../Bits.jsx';
import Heading from '../Heading.jsx';
import { useAction, useLoad } from '../hooks.js';
import { uploadPhoto } from '../PhotoInput.jsx';

const longDate = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const STATUS = { pending: ['pending', 'Waiting to be checked'], approved: ['active', 'Approved'], declined: ['blocked', 'Not accepted'] };

function Document({ doc, reload }) {
  const [editing, setEditing] = useState(!doc.status);
  const [number, setNumber] = useState('');
  const [expires, setExpires] = useState('');
  const [file, setFile] = useState(null);
  const { busy, error, run } = useAction();
  const save = (e) => {
    e.preventDefault();
    run(async () => {
      const path = await uploadPhoto(`/agent/documents/${doc.kind}/file`, file);
      await api(`/agent/documents/${doc.kind}`, { method: 'PUT', body: { number, expires_on: expires, file: path } });
      setEditing(false);
      await reload();
    });
  };
  const [cls, label] = doc.expired ? ['blocked', 'Expired'] : STATUS[doc.status] ?? [];
  return (
    <section className="edit-form document">
      <h2>{doc.label}</h2>
      {doc.status && (
        <>
          <p><strong>{doc.number}</strong>, valid until {longDate(doc.expires_on)} · <span className={`status ${cls}`}>{label}</span></p>
          {doc.status === 'declined' && doc.note && <p className="error">{doc.note}</p>}
          <img className="document-photo" src={`/api/agent/documents/${doc.kind}/file?v=${Date.parse(doc.uploaded_at)}`} alt={`Your ${doc.label.toLowerCase()}`} />
        </>
      )}
      {editing ? (
        <form onSubmit={save}>
          <Field label="Number, as printed" name="number" value={number} onChange={(e) => setNumber(e.target.value)} maxLength={30} />
          <Field label="Valid until" name="expires" type="date" min={todayInIndia()} value={expires} onChange={(e) => setExpires(e.target.value)} />
          <label className="field">
            <span>Photo of the document</span>
            <input type="file" name="photo" accept="image/jpeg,image/png,image/webp" required onChange={(e) => setFile(e.target.files[0] ?? null)} />
            <small>Only Tomato's admins see it.</small>
          </label>
          <p className="row">
            <button className="button" disabled={busy || !file}>{busy ? 'Uploading…' : 'Send for checking'}</button>
            {doc.status && <button type="button" className="link" onClick={() => setEditing(false)}>Cancel</button>}
          </p>
        </form>
      ) : <button className="button secondary" onClick={() => setEditing(true)}>{doc.expired || doc.status === 'declined' ? 'Upload again' : 'Replace'}</button>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

/** The agent's driving licence and vehicle registration. Both must be approved and in date to take orders. */
export function DocumentList() {
  const { data, error, reload } = useLoad('/agent/documents');
  if (error) return <p className="error" role="alert">{error}</p>;
  if (!data) return <p role="status">Loading your documents…</p>;
  return data.map((doc) => <Document key={doc.kind} doc={doc} reload={reload} />);
}

export default function AgentDocuments() {
  const { user } = useAuth();
  return (
    <>
      <Heading>Your documents</Heading>
      {user.vehicle === 'Bicycle'
        ? <p>You ride a bicycle, so you need no driving licence or registration. If you change to a scooter or motorcycle, upload both here first.</p>
        : <p>You need a valid driving licence and vehicle registration (RC) to deliver. When you renew one, upload the new one here before the old one expires, or you cannot go online.</p>}
      <DocumentList />
    </>
  );
}
