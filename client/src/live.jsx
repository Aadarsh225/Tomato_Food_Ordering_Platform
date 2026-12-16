import { useEffect, useRef } from 'react';
import { io } from 'socket.io-client';
import { useAuth } from './auth.jsx';

const listeners = new Set();
const announce = () => listeners.forEach((listener) => listener());

/** Keeps one live connection open while someone is logged in. */
export function LiveConnection() {
  const { user, refresh } = useAuth();
  const userId = user?.id;

  useEffect(() => {
    if (!userId) return;
    const socket = io();
    // A failed refresh is harmless here: it runs again on the next reconnect.
    const refreshAccount = () => refresh().catch(() => {});
    socket.on('changed', announce);
    // Also after a dropped connection, to catch up on anything missed.
    socket.on('connect', () => { announce(); refreshAccount(); });
    socket.on('account', refreshAccount);
    // The server closes the connection itself only when an account is blocked.
    socket.on('disconnect', (reason) => { if (reason === 'io server disconnect') refreshAccount(); });
    return () => socket.close();
  }, [userId]);
  return null;
}

/** Calls reload whenever the server reports a change. */
export function useLiveReload(reload) {
  const latest = useRef(reload);
  useEffect(() => { latest.current = reload; });
  useEffect(() => {
    const listener = () => latest.current();
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, []);
}
