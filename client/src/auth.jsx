import { createContext, use, useEffect, useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { SESSION_ENDED, api } from './api.js';
import { forgetTip, forgetViewed } from './recent.js';

const AuthContext = createContext(null);
export const useAuth = () => use(AuthContext);

export const homeFor = (user) => ({ admin: '/admin', support: '/admin', agent: '/agent', restaurant: '/kitchen' })[user?.role] ?? '/';

export function AuthProvider({ children }) {
  // undefined while the session is being checked, null when logged out
  const [user, setUser] = useState(undefined);
  const [error, setError] = useState('');

  const refresh = () => api('/auth/me').then(setUser);
  const start = () => { setError(''); refresh().catch((err) => setError(err.message)); };
  useEffect(() => {
    const onEnd = () => setUser(null);
    window.addEventListener(SESSION_ENDED, onEnd);
    start();
    return () => window.removeEventListener(SESSION_ENDED, onEnd);
  }, []);

  async function logout() {
    await api('/auth/logout', { method: 'POST' });
    forgetViewed();
    forgetTip();
    setUser(null);
  }

  if (error) return <div className="wrap notice" role="alert"><p>{error}</p><button className="button" onClick={start}>Try again</button></div>;
  if (user === undefined) return <p className="wrap notice" role="status">Loading…</p>;
  return <AuthContext value={{ user, setUser, refresh, logout }}>{children}</AuthContext>;
}

/** Shows child pages only to one role, or to any of a list. The server enforces the same rule on its data. */
export function RequireRole({ role }) {
  const { user } = useAuth();
  const location = useLocation();
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (![role].flat().includes(user.role)) return <Navigate to={homeFor(user)} replace />;
  return <Outlet />;
}

/** Pages for visitors and customers; everyone else goes to their own home. */
export function CustomerArea() {
  const { user } = useAuth();
  return homeFor(user) === '/' ? <Outlet /> : <Navigate to={homeFor(user)} replace />;
}

export function GuestOnly() {
  const { user } = useAuth();
  const { state } = useLocation();
  return user ? <Navigate to={state?.from ?? homeFor(user)} replace /> : <Outlet />;
}
