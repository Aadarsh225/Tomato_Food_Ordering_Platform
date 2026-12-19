import { Bell } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from './api.js';
import { formatTime } from './Bits.jsx';
import { useLoad } from './hooks.js';

/** The bell in the top bar: the latest notifications, kept even after the toast has gone. */
export default function Inbox() {
  const { data, reload } = useLoad('/notifications');
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  const { pathname } = useLocation();
  useEffect(() => { setOpen(false); }, [pathname]);
  useEffect(() => {
    if (!open) return undefined;
    const outside = (e) => { if (!box.current.contains(e.target)) setOpen(false); };
    const escape = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('click', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('click', outside); document.removeEventListener('keydown', escape); };
  }, [open]);

  const unread = data?.unread ?? 0;
  const toggle = () => {
    setOpen(!open);
    if (!open && unread) api('/notifications/read', { method: 'POST' }).then(reload, () => {});
  };
  return (
    <div className="inbox" ref={box}>
      <button className="link bell" aria-expanded={open} aria-label={unread ? `Notifications, ${unread} new` : 'Notifications'} onClick={toggle}>
        <Bell size={20} aria-hidden />{unread > 0 && <span className="badge">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div className="inbox-panel" onClick={(e) => { if (e.target.closest('a')) setOpen(false); }}>
          <h2>Notifications</h2>
          {!data ? <p role="status">Loading…</p> : data.items.length === 0 ? <p>Nothing yet. Order updates and offers will show up here.</p> : (
            <ul>
              {data.items.map((n) => (
                <li key={n.id} className={n.is_read ? '' : 'new'}>
                  <Link to={n.url || '/'}><strong>{n.title}</strong>{n.body && <span>{n.body}</span>}<time dateTime={n.created_at}>{formatTime(n.created_at)}</time></Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
