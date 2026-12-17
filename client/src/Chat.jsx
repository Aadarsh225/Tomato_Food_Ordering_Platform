import { MessageCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { clock } from './Bits.jsx';
import { useAction, useLoad } from './hooks.js';

let openChat = null;
/** True while this order's messages are on screen, so they need no separate note. */
export const isChatOpen = (orderId) => openChat === orderId;

/** A list of messages with a box to write the next one. */
export function Thread({ messages, who, empty, loadError, isClosed, autoFocus, onSend }) {
  const [text, setText] = useState('');
  const { busy, error, run } = useAction();
  const list = useRef(null);
  useEffect(() => { if (list.current) list.current.scrollTop = list.current.scrollHeight; }, [messages?.length]);

  const send = (event) => {
    event.preventDefault();
    if (!text.trim()) return;
    run(async () => { await onSend(text); setText(''); });
  };
  return (
    <div className="chat">
      <ul ref={list} aria-live="polite" aria-label={`Messages with ${who}`} tabIndex={0}>
        {messages?.length === 0 && <li className="chat-empty">{empty}</li>}
        {messages?.map((m) => <li key={m.id} className={m.mine ? 'mine' : undefined}><span className="sr-only">{m.mine ? 'You' : who}: </span>{m.text} <time dateTime={m.created_at}>{clock(m.created_at)}</time></li>)}
      </ul>
      {(error || loadError) && <p className="error" role="alert">{error || loadError}</p>}
      {!isClosed && (
        <form className="row" onSubmit={send}>
          <input aria-label={`Message to ${who}`} placeholder="Write a message" maxLength={500} autoFocus={autoFocus} autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} />
          <button className="button" disabled={busy}>Send</button>
        </form>
      )}
    </div>
  );
}

function Conversation({ orderId, who }) {
  const { data: messages, error, reload } = useLoad(`/chat/${orderId}`);
  useEffect(() => {
    openChat = orderId;
    return () => { openChat = null; };
  }, [orderId]);
  const send = async (text) => { await api(`/chat/${orderId}`, { method: 'POST', body: { text } }); await reload(); };
  return <Thread messages={messages} who={who} empty="No messages yet. This chat closes when the order is delivered." loadError={error} autoFocus onSend={send} />;
}

/** A button that opens the chat between a customer and their agent. */
export default function Chat({ orderId, name, unread }) {
  const [open, setOpen] = useState(false);
  const who = name.split(' ')[0];
  return (
    <div className="chat-box">
      <button className="button secondary call" aria-expanded={open} onClick={() => setOpen(!open)}>
        <MessageCircle size={17} aria-hidden /> {open ? 'Close chat' : `Message ${who}`}{!open && unread > 0 && ` (${unread} new)`}
      </button>
      {open && <Conversation orderId={orderId} who={who} />}
    </div>
  );
}
