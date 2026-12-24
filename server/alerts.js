import { Router } from 'express';
import { query } from './db.js';
import { HttpError } from './errors.js';
import { isId, text } from './input.js';
import { notifyChange, notifyUser } from './live.js';
import { mailIsSetUp, sendMail } from './mail.js';
import { ACTIVE } from './order-actions.js';
import { alertTextsOn, sendAlertTexts } from './sms.js';

// Anywhere on Earth: in an emergency the place matters more than whether it is inside a city Tomato serves.
const isPlace = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

/** The agent's open alert, or null. */
export async function openAlert(agentId) {
  const { rows: [alert] } = await query('SELECT id, created_at FROM help_alerts WHERE agent_id = $1 AND closed_at IS NULL', [agentId]);
  return alert ?? null;
}

/**
 * Raises an alert for every admin and support person. Uses the place the phone sent, else the agent's last known place.
 * Pressing again while one is open only updates the place, so staff are not alerted twice.
 */
export async function askForHelp(agent, body) {
  const { lat, lng } = body ?? {};
  const sent = isPlace(lat, lng);
  const { rows: [{ order_id: orderId, last_lat: lastLat, last_lng: lastLng }] } = await query(
    `SELECT o.id AS order_id, coalesce(o.agent_lat, u.lat) AS last_lat, coalesce(o.agent_lng, u.lng) AS last_lng
     FROM users u LEFT JOIN orders o ON o.agent_id = u.id AND o.status = ANY($2) WHERE u.id = $1 ORDER BY o.id DESC LIMIT 1`,
    [agent.id, ACTIVE],
  );
  const place = sent ? [lat, lng] : [lastLat, lastLng];
  const { rows: [made] } = await query(
    `INSERT INTO help_alerts (agent_id, order_id, lat, lng) VALUES ($1, $2, $3, $4)
     ON CONFLICT (agent_id) WHERE closed_at IS NULL DO UPDATE SET lat = coalesce(EXCLUDED.lat, help_alerts.lat), lng = coalesce(EXCLUDED.lng, help_alerts.lng)
     RETURNING id, (xmax = 0) AS is_new`,
    [agent.id, orderId, ...place],
  );
  if (made.is_new) {
    const { rows: staff } = await query("SELECT id, email, phone FROM users WHERE role IN ('admin', 'support') AND status = 'active'");
    for (const { id } of staff) {
      notifyUser(id, { title: `${agent.name} needs help`, body: `A delivery agent pressed the emergency button${orderId ? ` during order #${orderId}` : ''}. Call them now.`, url: '/admin' });
    }
    // Not awaited: the agent's phone gets its answer at once, whatever the text and email services do.
    tellStaffOutside(made.id, agent, orderId, place, staff).catch((err) => console.error('Could not send the emergency alert:', err.message));
  }
  notifyChange();
  return made;
}

/**
 * Reaches staff who are not looking at Tomato: a text message to every admin and support phone, or, when texts are
 * not set up or fail, an email to each of them. What was sent is saved on the alert, for the admin page.
 */
export async function tellStaffOutside(alertId, agent, orderId, [lat, lng], staff) {
  const phones = [...new Set(staff.map((s) => s.phone).filter((p) => /^[6-9]\d{9}$/.test(p)))];
  const place = lat == null ? 'not known' : `${Number(lat).toFixed(5)},${Number(lng).toFixed(5)}`;
  let sent;
  if (alertTextsOn() && phones.length && await sendAlertTexts(phones, { name: agent.name, phone: agent.phone || 'none', place })) {
    sent = `Texted to ${phones.length} staff ${phones.length === 1 ? 'phone' : 'phones'}.`;
  }
  const emails = [...new Set(staff.map((s) => s.email))];
  if (!sent && mailIsSetUp() && emails.length) {
    const map = lat == null ? 'Their location is not known.' : `Where they are: https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;
    const results = await Promise.allSettled(emails.map((to) => sendMail({
      to,
      subject: `Emergency: ${agent.name} needs help`,
      text: `${agent.name}, a Tomato delivery agent, pressed the emergency button${orderId ? ` during order #${orderId}` : ''}.\n\nCall them now: ${agent.phone || 'no number saved'}\n${map}\n\nMark it handled on the admin page once they are safe.`,
    })));
    const ok = results.filter((r) => r.status === 'fulfilled').length;
    if (ok) sent = `${alertTextsOn() ? 'The text message failed, so it was emailed' : 'Emailed'} to ${ok} staff.`;
  }
  sent ??= alertTextsOn() || mailIsSetUp() ? 'The text message and email both failed. Only staff with Tomato open were told.' : 'No text messages or email are set up. Only staff with Tomato open were told.';
  await query('UPDATE help_alerts SET sent_outside = $2 WHERE id = $1', [alertId, sent]);
  notifyChange();
}

/** The agent says they are safe. */
export async function cancelHelp(agentId) {
  const { rowCount } = await query("UPDATE help_alerts SET closed_at = now(), closed_by = $1, note = 'The agent said they are safe.' WHERE agent_id = $1 AND closed_at IS NULL", [agentId]);
  if (!rowCount) throw new HttpError(409, 'There is no open request for help.');
  notifyChange();
}

// Mounted inside the admin routes, which admins and support staff reach.
export const adminAlertRoutes = Router();

adminAlertRoutes.get('/', async (req, res) => {
  const { rows } = await query(
    `SELECT h.id, h.order_id, h.lat, h.lng, h.created_at, h.sent_outside, u.id AS agent_id, u.name AS agent_name, u.phone AS agent_phone
     FROM help_alerts h JOIN users u ON u.id = h.agent_id WHERE h.closed_at IS NULL ORDER BY h.created_at`,
  );
  res.json(rows);
});

adminAlertRoutes.post('/:id/close', async (req, res) => {
  const note = text(req.body?.note);
  if (!isId(req.params.id)) throw new HttpError(404, 'Alert not found.');
  if (!note) throw new HttpError(400, 'Say what was done, for the record.');
  if (note.length > 300) throw new HttpError(400, 'Keep the note under 300 characters.');
  const { rows: [closed] } = await query(
    'UPDATE help_alerts SET closed_at = now(), closed_by = $1, note = $2 WHERE id = $3 AND closed_at IS NULL RETURNING agent_id',
    [req.user.id, note, req.params.id],
  );
  if (!closed) throw new HttpError(409, 'This alert was already handled.');
  notifyChange();
  res.status(204).end();
});
