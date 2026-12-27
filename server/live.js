import { Server } from 'socket.io';
import { findUser } from './auth.js';
import { query } from './db.js';

let io;
const userRoom = (id) => `user:${id}`;

/**
 * Live messages only tell a page to reload through the API, so access rules stay in one
 * place. The exceptions are an agent's position, which changes too often to reload for, and
 * notifications, which go to one person.
 */
export function startLive(httpServer) {
  io = new Server(httpServer, { serveClient: false, maxHttpBufferSize: 10_000 });
  io.use(async (socket, next) => {
    try {
      const user = await findUser(socket.request);
      if (!user) return next(new Error('Not logged in'));
      socket.join(userRoom(user.id));
      if (user.role !== 'customer') socket.join('staff');
      if (['admin', 'support'].includes(user.role)) socket.join('admins');
      next();
    } catch (err) {
      next(err);
    }
  });
  return io;
}

/** Tells admins, agents and restaurants, plus one customer if given, to reload. Call after the change is saved. */
export function notifyChange(customerId) {
  io?.to(customerId ? ['staff', userRoom(customerId)] : 'staff').emit('changed');
}

/** Sends an agent's position to admins and to the customer waiting for them, and to nobody else. */
export const sendLocation = (customerId, location) => io?.to(['admins', userRoom(customerId)]).emit('location', location);

/** Shows one person a notification: { title, body, url }, with `chat` set to the order ID for a chat message. */
let saving = Promise.resolve();
export function notifyUser(userId, note) {
  const send = () => io?.to(userRoom(userId)).emit('notify', note);
  if (note.chat) return send();
  // Saved first, so the page that reloads on this note already finds it. Saved one at a time, so notes keep their order. Only the latest 100 are kept.
  saving = saving.then(() => query(
    `WITH added AS (INSERT INTO notifications (user_id, title, body, url) VALUES ($1, $2, $3, $4) RETURNING id)
     DELETE FROM notifications WHERE user_id = $1 AND id < (SELECT id FROM notifications WHERE user_id = $1 ORDER BY id DESC OFFSET 99 LIMIT 1)`,
    [userId, note.title, note.body ?? '', note.url ?? '/'],
  )).catch((err) => console.error('Could not save a notification:', err.message)).then(send);
}
/** Resolves once every notification sent so far is saved; for tests. */
export const notificationsSaved = () => saving;
/** Tells one person's own pages to reload. */
export const notifyOwnPages = (userId) => io?.to(userRoom(userId)).emit('changed');
export const notifyAccount = (userId) => io?.to(userRoom(userId)).emit('account');
export const disconnectUser = (userId) => io?.in(userRoom(userId)).disconnectSockets(true);
