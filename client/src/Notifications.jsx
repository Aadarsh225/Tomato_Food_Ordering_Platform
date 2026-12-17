import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from './auth.jsx';
import { isChatOpen } from './Chat.jsx';
import { useNotes } from './live.jsx';

const SHOW_MS = 8000;
const ASKED_KEY = 'tomato-notifications-asked';

/** Asks once whether this browser may show notifications while the tab is in the background. */
function Ask() {
  const [open, setOpen] = useState(() => 'Notification' in window && Notification.permission === 'default' && !localStorage.getItem(ASKED_KEY));
  if (!open) return null;
  const close = () => { localStorage.setItem(ASKED_KEY, '1'); setOpen(false); };
  return (
    <div className="wrap ask">
      <p>Get order updates and messages while you use another tab?</p>
      <button className="button secondary" onClick={() => Notification.requestPermission().finally(close)}>Turn on</button>
      <button className="link" onClick={close}>No thanks</button>
    </div>
  );
}

export default function Notifications() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [notes, setNotes] = useState([]);
  const nextId = useRef(0);
  const close = (id) => setNotes((list) => list.filter((note) => note.id !== id));

  useEffect(() => { setNotes([]); }, [user?.id]);

  useNotes((note) => {
    if (document.hidden && window.Notification?.permission === 'granted') {
      // The tag stops several open tabs from each showing the same one. Phones do not allow this call, and then only the note in the page is shown.
      try {
        const shown = new Notification(note.title, { body: note.body, icon: '/tomato.svg', tag: `${note.url} ${note.title} ${note.body}` });
        shown.onclick = () => { window.focus(); navigate(note.url); shown.close(); };
      } catch { /* shown in the page instead */ }
    }
    if (note.chat && isChatOpen(note.chat)) return;
    const id = nextId.current++;
    setNotes((list) => [...list.slice(-3), { ...note, id }]);
    setTimeout(() => close(id), SHOW_MS);
  });

  return (
    <>
      {user && <Ask />}
      <ul className="toasts" aria-live="polite">
        {notes.map((note) => (
          <li key={note.id}>
            <button className="toast" onClick={() => { close(note.id); navigate(note.url); }}><strong>{note.title}</strong><span>{note.body}</span></button>
            <button className="toast-close" aria-label="Dismiss" onClick={() => close(note.id)}><X size={18} aria-hidden /></button>
          </li>
        ))}
      </ul>
    </>
  );
}
