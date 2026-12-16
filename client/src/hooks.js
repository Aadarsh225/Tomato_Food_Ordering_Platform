import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { useLiveReload } from './live.jsx';

/** Loads a path and keeps it up to date. Old data stays on screen while reloading. */
export function useLoad(path) {
  const [state, setState] = useState({});
  const latest = useRef(0);
  const reload = useCallback(async () => {
    const request = ++latest.current;
    let next;
    try { next = { path, data: await api(path) }; } catch (err) { next = { error: err.message }; }
    if (request !== latest.current) return;
    setState((old) => (next.error && old.path === path ? { ...old, error: next.error } : { path, ...next }));
  }, [path]);
  useEffect(() => { reload(); return () => { latest.current++; }; }, [reload]);
  useLiveReload(reload);
  return state.path === path ? { ...state, reload } : { reload };
}

/** Runs one request at a time and keeps its error. run() resolves to true when it worked. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (action) => {
    setBusy(true);
    setError('');
    try {
      await action();
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

/** The current time, updated often enough for "minutes left" messages. */
export function useNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
