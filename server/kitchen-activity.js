import { Router } from 'express';
import { query } from './db.js';
import { staffMayUse } from './kitchen-staff.js';

/** What each kitchen action says in the log, from its path and request. `{dish}` becomes the dish's name. */
const ACTIONS = [
  [/^\/orders\/(\d+)\/accept$/, (m, body) => `Accepted order #${m[1]}, ready in ${body.minutes} minutes`],
  [/^\/orders\/(\d+)\/reject$/, (m, body) => `Rejected order #${m[1]}: ${body.reason}`],
  [/^\/orders\/(\d+)\/more-time$/, (m, body) => `Added ${body.minutes} minutes to order #${m[1]}`],
  [/^\/orders\/(\d+)\/items\/\d+\/ran-out$/, (m) => `Told the customer a dish ran out in order #${m[1]}`],
  [/^\/orders\/(\d+)\/ready$/, (m) => `Marked order #${m[1]} ready`],
  [/^\/orders\/(\d+)\/collected$/, (m) => `Handed over takeaway order #${m[1]}`],
  [/^\/orders\/(\d+)\/notes$/, (m, body) => `Sent a note about order #${m[1]}: ${body.text}`],
  [/^\/bookings\/(\d+)\/(confirm|decline)$/, (m) => `${m[2] === 'confirm' ? 'Confirmed' : 'Declined'} table booking #${m[1]}`],
  [/^\/items\/(\d+)$/, (m, body) => `Marked {dish} ${body.is_available ? 'available' : 'sold out'}`],
  [/^\/busy$/, (m, body) => (body.minutes ? `Set busy: ${body.minutes} extra minutes for an hour` : 'Back to the normal delivery time')],
  [/^\/pause$/, (m, body) => (body.paused ? 'Paused new orders for 30 minutes' : 'Took new orders again')],
];

/**
 * Records who did each kitchen action that staff may do, once it has worked, so the owner can see it.
 * The owner's own actions are recorded too, so the log is complete.
 */
export function recordKitchenActivity(req, res, next) {
  if (req.method !== 'GET' && staffMayUse(req)) {
    const found = ACTIONS.map(([path, say]) => [path.exec(req.path), say]).find(([m]) => m);
    if (found) {
      const [m, say] = found;
      const action = say(m, req.body ?? {});
      const { id: restaurantId } = req.restaurant;
      res.on('finish', () => {
        if (res.statusCode >= 300) return;
        query(
          `INSERT INTO kitchen_activity (restaurant_id, user_id, action)
           VALUES ($1, $2, replace($3, '{dish}', coalesce((SELECT name FROM menu_items WHERE id = $4 AND restaurant_id = $1), 'a dish')))`,
          [restaurantId, req.user.id, action, /^\/items\//.test(req.path) ? Number(m[1]) : null],
        ).catch((err) => console.error('Could not record kitchen activity:', err.message));
      });
    }
  }
  next();
}

// Mounted inside the kitchen routes. Staff may not use it, as staffMayUse does not list it.
export const kitchenActivityRoutes = Router();

/** The latest 200 actions in the last 30 days, newest first, with who did them. */
kitchenActivityRoutes.get('/', async (req, res) => {
  const { rows } = await query(
    `SELECT a.id, a.action, a.created_at, u.name AS by_name, u.restaurant_id IS NULL AS by_owner
     FROM kitchen_activity a JOIN users u ON u.id = a.user_id
     WHERE a.restaurant_id = $1 AND a.created_at > now() - interval '30 days' ORDER BY a.id DESC LIMIT 200`,
    [req.restaurant.id],
  );
  res.json(rows);
});
