import { Router } from 'express';
import { adminCatalogRoutes } from './admin-catalog.js';
import { adminDashboardRoutes } from './admin-dashboard.js';
import { adminOrderRoutes } from './admin-orders.js';
import { COD_REFUSAL_LIMIT } from './order-actions.js';
import { cashInHand } from './cash.js';
import { adminBannerRoutes, adminReportRoutes } from './admin-reports.js';
import { adminPayoutRoutes } from './payouts.js';
import { adminSponsorRoutes } from './sponsored.js';
import { adminAlertRoutes } from './alerts.js';
import { DOCUMENT_SUMMARY, adminDocumentRoutes, requirePapers } from './documents.js';
import { adminLogRoutes, logAdminChanges } from './admin-log.js';
import { requireRole } from './auth.js';
import { supportMayUse, teamRoutes } from './team.js';
import { customerNoteRoutes } from './customer-notes.js';
import { adminAnnouncementRoutes } from './announcements.js';
import { adminCityPauseRoutes } from './city-pauses.js';
import { adminReviewReportRoutes } from './review-reports.js';
import { query, transaction } from './db.js';
import { HttpError } from './errors.js';
import { adminApplicationRoutes } from './partners.js';
import { isId, text } from './input.js';
import { disconnectUser, notifyAccount, notifyChange } from './live.js';
import { restaurantLoginRoutes } from './restaurant-logins.js';
import { restaurantWarningRoutes } from './restaurant-warnings.js';
import { agentRating } from './reviews.js';
import { adminSupportRoutes, customerRisk } from './support.js';

export const adminRoutes = Router();
// Support staff get only their pages; everything else is for admins.
adminRoutes.use((req, res, next) => (req.user?.role === 'support' && supportMayUse(req) ? next() : requireRole('admin')(req, res, next)));
adminRoutes.use(logAdminChanges);
adminRoutes.use('/activity', adminLogRoutes);
adminRoutes.use('/customers/:id/notes', customerNoteRoutes);
adminRoutes.use('/team', teamRoutes);
adminRoutes.use('/orders', adminOrderRoutes);
adminRoutes.use('/alerts', adminAlertRoutes);
adminRoutes.use('/agents/:id/documents', (req, res, next) => next(isId(req.params.id) ? undefined : new HttpError(404, 'Delivery agent not found.')), adminDocumentRoutes);
adminRoutes.use('/dashboard', adminDashboardRoutes);
adminRoutes.use('/reports', adminReportRoutes);
adminRoutes.use('/payouts', adminPayoutRoutes);
adminRoutes.use('/sponsored', adminSponsorRoutes);
adminRoutes.use('/banners', adminBannerRoutes);
adminRoutes.use('/announcements', adminAnnouncementRoutes);
adminRoutes.use('/city-pauses', adminCityPauseRoutes);
adminRoutes.use('/review-reports', adminReviewReportRoutes);
adminRoutes.use('/support', adminSupportRoutes);
adminRoutes.use('/applications', adminApplicationRoutes);
adminRoutes.use('/restaurants/:id/login', restaurantLoginRoutes);
adminRoutes.use('/restaurant-warnings', restaurantWarningRoutes);
adminRoutes.use(adminCatalogRoutes);

const agentColumns = `id, name, email, phone, vehicle, city, status, is_online, lat, lng, created_at, CASE WHEN break_until > now() THEN break_until END AS break_until,
  EXISTS (SELECT 1 FROM orders o WHERE o.agent_id = users.id AND o.status NOT IN ('delivered', 'cancelled')) AS is_busy,
  ${agentRating('users.id')} AS rating, ${cashInHand('users.id')} AS cash_in_hand, ${DOCUMENT_SUMMARY}`;

adminRoutes.get('/agents', async (req, res) => {
  const { rows } = await query(
    `SELECT ${agentColumns} FROM users WHERE role = 'agent' ORDER BY (status = 'pending') DESC, created_at DESC`,
  );
  res.json(rows);
});

adminRoutes.patch('/agents/:id', async (req, res) => {
  const { status } = req.body ?? {};
  if (!['active', 'blocked'].includes(status)) throw new HttpError(400, 'Choose active or blocked.');
  if (!isId(req.params.id)) throw new HttpError(404, 'Delivery agent not found.');

  const agent = await transaction(async (db) => {
    // Orders are locked before agents everywhere, so transactions cannot wait on each other.
    await db.query('SELECT 1 FROM orders WHERE offered_to = $1 ORDER BY id FOR UPDATE', [req.params.id]);
    // Locked so an order cannot be offered to this agent while they are being blocked.
    await db.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (status === 'active') await requirePapers(db, req.params.id, 'Approve their driving licence and vehicle registration first, and check they are in date.');
    const { rows } = await db.query(
      `UPDATE users SET status = $1, is_online = is_online AND $2,
         lat = CASE WHEN $2 THEN lat END, lng = CASE WHEN $2 THEN lng END
       WHERE id = $3 AND role = 'agent' RETURNING ${agentColumns}`,
      [status, status === 'active', req.params.id],
    );
    if (rows[0] && status === 'blocked') {
      if (rows[0].is_busy) throw new HttpError(409, `${rows[0].name} has a delivery in progress. Give it to someone else or wait until it is done.`);
      await db.query('DELETE FROM sessions WHERE user_id = $1', [rows[0].id]);
      // Their unanswered offers go back to all agents.
      await db.query('UPDATE orders SET offered_to = NULL, offer_expires_at = NULL WHERE offered_to = $1', [rows[0].id]);
    }
    return rows[0];
  });
  if (!agent) throw new HttpError(404, 'Delivery agent not found.');
  if (agent.status === 'blocked') disconnectUser(agent.id);
  else notifyAccount(agent.id);
  notifyChange();
  res.json(agent);
});

/** Customers, newest first. ?flagged=1 lists only those flagged for refunds. */
adminRoutes.get('/customers', async (req, res) => {
  const q = text(req.query.q).slice(0, 80).toLowerCase();
  const { rows } = await query(
    `SELECT * FROM (
       SELECT u.id, u.name, u.email, u.phone, u.status, u.cod_refusals, u.cod_refusals >= ${COD_REFUSAL_LIMIT} AS cash_off, u.created_at, count(o.id)::int AS orders,
         coalesce(sum(o.total + o.wallet_used) FILTER (WHERE o.status = 'delivered'), 0)::int AS spent, ${customerRisk('u.id')} AS risk,
         (SELECT count(*)::int FROM customer_notes n WHERE n.customer_id = u.id) AS notes
       FROM users u LEFT JOIN orders o ON o.customer_id = u.id
       WHERE u.role = 'customer' AND position($1 IN lower(concat_ws(' ', u.name, u.email, u.phone))) > 0
       GROUP BY u.id
     ) c WHERE NOT $2 OR (c.risk->>'flagged')::boolean ORDER BY c.id DESC LIMIT 100`,
    [q, req.query.flagged === '1'],
  );
  res.json(rows);
});

/** An admin clears a refund flag after looking into it. The note is kept in the admin log. Support staff cannot. */
adminRoutes.post('/customers/:id/clear-risk', async (req, res) => {
  if (req.user.role !== 'admin') throw new HttpError(403, 'Only an admin can clear a flag.');
  const note = text(req.body?.note);
  if (note.length < 5 || note.length > 300) throw new HttpError(400, 'Say why the flag can be cleared, in 5 to 300 characters.');
  const { rowCount } = isId(req.params.id) ? await query("UPDATE users SET risk_cleared_at = now() WHERE id = $1 AND role = 'customer'", [req.params.id]) : { rowCount: 0 };
  if (!rowCount) throw new HttpError(404, 'Customer not found.');
  res.status(204).end();
});

/** Lets a customer pay in cash again, starting their count of refused orders from zero. */
adminRoutes.post('/customers/:id/allow-cash', async (req, res) => {
  const { rowCount } = isId(req.params.id) ? await query("UPDATE users SET cod_refusals = 0 WHERE id = $1 AND role = 'customer'", [req.params.id]) : { rowCount: 0 };
  if (!rowCount) throw new HttpError(404, 'Customer not found.');
  res.status(204).end();
});

// Orders already placed by a blocked customer still go ahead; an admin can cancel them.
adminRoutes.patch('/customers/:id', async (req, res) => {
  const { status } = req.body ?? {};
  if (!['active', 'blocked'].includes(status)) throw new HttpError(400, 'Choose active or blocked.');
  if (!isId(req.params.id)) throw new HttpError(404, 'Customer not found.');
  await transaction(async (db) => {
    const { rowCount } = await db.query("UPDATE users SET status = $1 WHERE id = $2 AND role = 'customer'", [status, req.params.id]);
    if (!rowCount) throw new HttpError(404, 'Customer not found.');
    if (status === 'blocked') await db.query('DELETE FROM sessions WHERE user_id = $1', [req.params.id]);
  });
  if (status === 'blocked') disconnectUser(req.params.id);
  res.status(204).end();
});
