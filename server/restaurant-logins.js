import { Router } from 'express';
import { hashPassword, readAccount, readPassword } from './auth.js';
import { query, transaction } from './db.js';
import { HttpError } from './errors.js';
import { isId } from './input.js';
import { disconnectUser, notifyChange } from './live.js';
import { lockRestaurant } from './menu.js';

// Mounted inside the admin routes, which already require the admin role.
export const restaurantLoginRoutes = Router({ mergeParams: true });

async function findLogin(restaurantId) {
  const { rows: [row] } = isId(restaurantId)
    ? await query('SELECT u.id, u.name, u.email, u.phone FROM restaurants r LEFT JOIN users u ON u.id = r.owner_id WHERE r.id = $1', [restaurantId])
    : { rows: [] };
  if (!row) throw new HttpError(404, 'Restaurant not found.');
  return row.id ? row : null;
}

async function requireLogin(restaurantId) {
  const login = await findLogin(restaurantId);
  if (!login) throw new HttpError(404, 'This restaurant has no login.');
  return login;
}

restaurantLoginRoutes.get('/', async (req, res) => res.json(await findLogin(req.params.id)));

restaurantLoginRoutes.post('/', async (req, res) => {
  if (!isId(req.params.id)) throw new HttpError(404, 'Restaurant not found.');
  const account = readAccount(req.body);
  const passwordHash = await hashPassword(account.password);
  await transaction(async (db) => {
    await lockRestaurant(db, req.params.id);
    const { rows: [restaurant] } = await db.query('SELECT owner_id FROM restaurants WHERE id = $1', [req.params.id]);
    if (restaurant.owner_id) throw new HttpError(409, 'This restaurant already has a login.');
    const { rows: [user] } = await db.query(
      `INSERT INTO users (name, email, phone, password_hash, role) VALUES ($1, $2, $3, $4, 'restaurant') ON CONFLICT DO NOTHING RETURNING id`,
      [account.name, account.email, account.phone, passwordHash],
    );
    if (!user) throw new HttpError(409, 'An account with this email already exists. Use a different email.');
    await db.query('UPDATE restaurants SET owner_id = $1 WHERE id = $2', [user.id, req.params.id]);
  });
  notifyChange();
  res.status(201).json(await findLogin(req.params.id));
});

restaurantLoginRoutes.put('/password', async (req, res) => {
  const { id } = await requireLogin(req.params.id);
  await query('UPDATE users SET password_hash = $1 WHERE id = $2', [await hashPassword(readPassword(req.body?.password)), id]);
  await query('DELETE FROM sessions WHERE user_id = $1', [id]);
  disconnectUser(id);
  res.status(204).end();
});

restaurantLoginRoutes.delete('/', async (req, res) => {
  const { id } = await requireLogin(req.params.id);
  await query('DELETE FROM users WHERE id = $1', [id]);
  disconnectUser(id);
  notifyChange();
  res.status(204).end();
});
