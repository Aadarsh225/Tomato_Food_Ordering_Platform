import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { Field } from '../AuthForm.jsx';
import Heading from '../Heading.jsx';
import { useAction } from '../hooks.js';

/** Sends one form to the API, then shows what comes next. */
function OneStep({ title, intro, submit, endpoint, extra, done, children }) {
  const [finished, setFinished] = useState(false);
  const { busy, error, run } = useAction();
  const send = (event) => {
    event.preventDefault();
    const body = { ...Object.fromEntries(new FormData(event.currentTarget)), ...extra };
    run(async () => { await api(endpoint, { method: 'POST', body }); setFinished(true); });
  };
  return (
    <div className="auth">
      <form onSubmit={send}>
        <Heading>{title}</Heading>
        {finished ? <p role="status">{done}</p> : (
          <>
            <p>{intro}</p>
            {children}
            {error && <p className="error" role="alert">{error}</p>}
            <button className="button" disabled={busy}>{busy ? 'Please wait…' : submit}</button>
          </>
        )}
        <div className="auth-footer"><Link to="/login">Go to log in</Link></div>
      </form>
      <img src="/images/pizza.jpg" alt="" />
    </div>
  );
}

export function ForgotPassword() {
  return (
    <OneStep title="Forgot your password?" intro="Enter your email and we will send you a link to choose a new one." submit="Send the link" endpoint="/auth/forgot" done="If that email has an account, a link is on its way. It works for 30 minutes. Check your spam folder too.">
      <Field label="Email" name="email" type="email" autoComplete="username" maxLength={200} />
    </OneStep>
  );
}

export function ResetPassword() {
  const token = location.hash.slice(1);
  if (!token) return <div className="notice"><Heading>Choose a new password</Heading><p>This link is not complete. Open it again from the email, or ask for a new one.</p><Link to="/forgot-password">Ask for a new link</Link></div>;
  return (
    <OneStep title="Choose a new password" intro="You will be logged out everywhere else." submit="Save password" endpoint="/auth/reset" extra={{ token }} done="Your password was changed. You can log in with it now.">
      <Field label="New password" name="password" type="password" autoComplete="new-password" minLength={8} maxLength={128} hint="8 or more characters" />
    </OneStep>
  );
}
