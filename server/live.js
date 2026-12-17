import { Server } from 'socket.io';
import { findUser } from './auth.js';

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
      if (user.role === 'admin') socket.join('admins');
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
export const notifyUser = (userId, note) => io?.to(userRoom(userId)).emit('notify', note);
/** Tells one person's own pages to reload. */
export const notifyOwnPages = (userId) => io?.to(userRoom(userId)).emit('changed');
export const notifyAccount = (userId) => io?.to(userRoom(userId)).emit('account');
export const disconnectUser = (userId) => io?.in(userRoom(userId)).disconnectSockets(true);
