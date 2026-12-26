import { randomBytes } from 'node:crypto';
import { access, mkdir, writeFile } from 'node:fs/promises';
import express, { Router } from 'express';
import { query } from './db.js';
import { HttpError } from './errors.js';
import { text } from './input.js';
import { createLimiter } from './limiter.js';
import { notifyChange, notifyUser } from './live.js';
import { imageType, uploadDir } from './menu.js';

/** Not under /uploads, which anyone can open: only the agent and admins get these, through the API. */
export const documentDir = `${uploadDir}-documents`;
export const DOCUMENTS = { licence: 'Driving licence', vehicle: 'Vehicle registration (RC)' };
const KINDS = Object.keys(DOCUMENTS);
const TODAY = "(now() AT TIME ZONE 'Asia/Kolkata')::date";
const REMIND_DAYS = 7;
// Only the automated tests set this, so the many delivery tests need not upload papers for every agent.
const optional = () => process.env.AGENT_DOCUMENTS_OPTIONAL === '1';

/** SQL that is true when the agent with the given ID has every document approved and in date. */
// A bicycle needs no driving licence or registration.
const PAPERS_OK = (id) => `((SELECT count(*) FROM agent_documents d WHERE d.agent_id = ${id} AND d.status = 'approved' AND d.expires_on >= ${TODAY}) = ${KINDS.length}
  OR (SELECT pv.vehicle FROM users pv WHERE pv.id = ${id}) = 'Bicycle')`;
const COLUMNS = `kind, number, to_char(expires_on, 'YYYY-MM-DD') AS expires_on, status, note, uploaded_at, expires_on < ${TODAY} AS expired`;

/** Refuses unless the agent's papers are approved and in date. `db` is a client or anything with query(). */
export async function requirePapers(db, agentId, message) {
  if (optional()) return;
  const { rows: [{ ok }] } = await db.query(`SELECT ${PAPERS_OK('$1')} AS ok`, [agentId]);
  if (!ok) throw new HttpError(409, message);
}

const readKind = (kind) => {
  if (!KINDS.includes(kind)) throw new HttpError(404, 'Document not found.');
  return kind;
};
const sendFile = (res, file) => res.sendFile(file, { root: documentDir, headers: { 'Cache-Control': 'private, no-store' } });

// Agents use these while still waiting for approval, so they are mounted before the agent routes, which need an approved agent.
// app.js limits them to agents.
export const agentDocumentRoutes = Router();

agentDocumentRoutes.get('/', async (req, res) => {
  const { rows } = await query(`SELECT ${COLUMNS} FROM agent_documents WHERE agent_id = $1`, [req.user.id]);
  res.json(KINDS.map((kind) => ({ kind, label: DOCUMENTS[kind], ...rows.find((r) => r.kind === kind) })));
});

const uploads = createLimiter(20, 60 * 60_000);
agentDocumentRoutes.post('/:kind/file', (req, res, next) => {
  readKind(req.params.kind);
  if (uploads.isReached(req.user.id)) throw new HttpError(429, 'You have uploaded many photos. Please try again in an hour.');
  uploads.add(req.user.id);
  next();
}, express.raw({ type: 'image/*', limit: '5mb' }), async (req, res) => {
  const type = Buffer.isBuffer(req.body) ? imageType(req.body) : null;
  if (!type) throw new HttpError(400, 'Choose a JPG, PNG or WebP photo.');
  const name = `${randomBytes(12).toString('hex')}.${type}`;
  await mkdir(documentDir, { recursive: true });
  await writeFile(`${documentDir}/${name}`, req.body);
  res.status(201).json({ path: name });
});

/** Saves or replaces a document. A new one waits for an admin again. */
agentDocumentRoutes.put('/:kind', async (req, res) => {
  const kind = readKind(req.params.kind);
  const number = text(req.body?.number).toUpperCase();
  const { expires_on: expires, file } = req.body ?? {};
  if (!/^[A-Z0-9][A-Z0-9 -]{3,29}$/.test(number)) throw new HttpError(400, 'Enter the number as printed, in letters and digits.');
  if (typeof expires !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(expires) || Number.isNaN(Date.parse(expires))) throw new HttpError(400, 'Enter the expiry date.');
  if (typeof file !== 'string' || !/^[0-9a-f]{24}\.(jpg|png|webp)$/.test(file)) throw new HttpError(400, 'Add a photo of the document.');
  await access(`${documentDir}/${file}`).catch(() => { throw new HttpError(400, 'Add a photo of the document.'); });
  const { rows: [{ ok }] } = await query(`SELECT $1::date > ${TODAY} AND $1::date < ${TODAY} + interval '25 years' AS ok`, [expires]);
  if (!ok) throw new HttpError(400, 'This document has expired. Renew it first.');
  await query(
    `INSERT INTO agent_documents (agent_id, kind, number, expires_on, file) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (agent_id, kind) DO UPDATE SET number = $3, expires_on = $4, file = $5, status = 'pending', note = '',
       uploaded_at = now(), reviewed_at = NULL, reviewed_by = NULL, reminded_for = NULL`,
    [req.user.id, kind, number, expires, file],
  );
  notifyChange();
  res.status(204).end();
});

agentDocumentRoutes.get('/:kind/file', async (req, res) => {
  const { rows: [doc] } = await query('SELECT file FROM agent_documents WHERE agent_id = $1 AND kind = $2', [req.user.id, readKind(req.params.kind)]);
  if (!doc) throw new HttpError(404, 'Document not found.');
  sendFile(res, doc.file);
});

// Mounted inside the admin routes at /agents/:id/documents, for admins only.
export const adminDocumentRoutes = Router({ mergeParams: true });

adminDocumentRoutes.get('/:kind/file', async (req, res) => {
  const { rows: [doc] } = await query('SELECT file FROM agent_documents WHERE agent_id = $1 AND kind = $2', [req.params.id, readKind(req.params.kind)]);
  if (!doc) throw new HttpError(404, 'Document not found.');
  sendFile(res, doc.file);
});

adminDocumentRoutes.post('/:kind', async (req, res) => {
  const kind = readKind(req.params.kind);
  const { approve } = req.body ?? {};
  const note = text(req.body?.note);
  if (typeof approve !== 'boolean') throw new HttpError(400, 'Approve or decline the document.');
  if (!approve && !note) throw new HttpError(400, 'Tell the agent what is wrong, so they can fix it.');
  if (note.length > 300) throw new HttpError(400, 'Keep the note under 300 characters.');
  const { rows: [doc] } = await query(
    `UPDATE agent_documents SET status = $3, note = $4, reviewed_at = now(), reviewed_by = $5
     WHERE agent_id = $1 AND kind = $2 AND status = 'pending' RETURNING agent_id`,
    [req.params.id, kind, approve ? 'approved' : 'declined', approve ? '' : note, req.user.id],
  );
  if (!doc) throw new HttpError(409, 'There is no new document to check.');
  notifyUser(doc.agent_id, approve
    ? { title: `Your ${DOCUMENTS[kind].toLowerCase()} is approved`, body: 'Thank you.', url: '/agent/documents' }
    : { title: `Please upload your ${DOCUMENTS[kind].toLowerCase()} again`, body: note, url: '/agent/documents' });
  notifyChange();
  res.status(204).end();
});

/** A summary of an agent's documents for the admin's list, for a query on `users`. */
export const DOCUMENT_SUMMARY = `(SELECT coalesce(json_agg(json_build_object('kind', d.kind, 'number', d.number, 'expires_on', to_char(d.expires_on, 'YYYY-MM-DD'),
  'status', d.status, 'note', d.note, 'expired', d.expires_on < ${TODAY}) ORDER BY d.kind), '[]') FROM agent_documents d WHERE d.agent_id = users.id) AS documents`;

/** Reminds agents a week before a document expires, once, and takes agents with lapsed papers offline. */
export async function checkPapers(goOffline) {
  const { rows: due } = await query(
    `UPDATE agent_documents SET reminded_for = expires_on
     WHERE status = 'approved' AND expires_on BETWEEN ${TODAY} AND ${TODAY} + $1::int AND reminded_for IS DISTINCT FROM expires_on
     RETURNING agent_id, kind, to_char(expires_on, 'FMDD Mon YYYY') AS day`,
    [REMIND_DAYS],
  );
  for (const d of due) {
    notifyUser(d.agent_id, { title: `Your ${DOCUMENTS[d.kind].toLowerCase()} expires on ${d.day}`, body: 'Upload the renewed one before then, or you cannot go online.', url: '/agent/documents' });
  }
  if (optional()) return;
  const { rows: lapsed } = await query(`SELECT id FROM users WHERE role = 'agent' AND is_online AND NOT ${PAPERS_OK('users.id')}`);
  for (const { id } of lapsed) {
    await goOffline(id);
    notifyUser(id, { title: 'You are offline', body: 'A document has expired or needs checking. Upload it again to go back online.', url: '/agent/documents' });
  }
  if (lapsed.length) notifyChange();
}
