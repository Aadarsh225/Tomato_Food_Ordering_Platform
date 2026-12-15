import { useState } from 'react';
import { useAuth } from '../auth.jsx';

export default function AgentHome() {
  const { user, refresh } = useAuth();
  const [message, setMessage] = useState('');
  const firstName = user.name.split(' ')[0];

  if (user.status === 'pending') {
    const check = () => refresh()
      .then(() => setMessage('Your application is still being reviewed.'))
      .catch((err) => setMessage(err.message));
    return (
      <>
        <h1>Thanks, {firstName}. Your application is in review.</h1>
        <p>You can take orders once an admin approves your account.</p>
        <button className="button" onClick={check}>Check status</button>
        <p role="status">{message}</p>
      </>
    );
  }
  return (
    <>
      <h1>Hi {firstName}, you’re approved</h1>
      <p>There are no delivery orders yet.</p>
      <dl className="details">
        <dt>Vehicle</dt><dd>{user.vehicle}</dd>
        <dt>Mobile</dt><dd>{user.phone}</dd>
      </dl>
    </>
  );
}
