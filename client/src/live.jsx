import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { useAuth } from './auth.jsx';

const listeners = new Set();
const announce = () => listeners.forEach((listener) => listener());
const locationListeners = new Set();
const noteListeners = new Set();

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
    socket.on('location', (location) => locationListeners.forEach((listener) => listener(location)));
    // A chat message comes only as a note, so pages reload for notes too.
    socket.on('notify', (note) => { noteListeners.forEach((listener) => listener(note)); announce(); });
    // Also after a dropped connection, to catch up on anything missed.
    socket.on('connect', () => { announce(); refreshAccount(); });
    socket.on('account', refreshAccount);
    // The server closes the connection itself only when an account is blocked.
    socket.on('disconnect', (reason) => { if (reason === 'io server disconnect') refreshAccount(); });
    return () => socket.close();
  }, [userId]);
  return null;
}

function useListener(set, handler) {
  const latest = useRef(handler);
  useEffect(() => { latest.current = handler; });
  useEffect(() => {
    const listener = (value) => latest.current(value);
    set.add(listener);
    return () => set.delete(listener);
  }, [set]);
}

/** Calls reload whenever the server reports a change. */
export const useLiveReload = (reload) => useListener(listeners, reload);
/** Calls onNote with each notification for this user. */
export const useNotes = (onNote) => useListener(noteListeners, onNote);

/**
 * The newest known position of an order's agent, or null. `loaded` is the one that came with
 * the page. A change of agent drops the previous agent's position.
 */
export function useAgentPosition(orderId, agentName, loaded) {
  const [live, setLive] = useState(null);
  useEffect(() => {
    const listener = (location) => { if (location.orderId === orderId) setLive(location); };
    locationListeners.add(listener);
    return () => { locationListeners.delete(listener); setLive(null); };
  }, [orderId, agentName]);
  if (!agentName) return null;
  return live && (!loaded || live.at > loaded.at) ? live : loaded ?? null;
}
