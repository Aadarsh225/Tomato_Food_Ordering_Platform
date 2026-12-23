import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import AuthForm, { Field } from '../AuthForm.jsx';
import { useAuth } from '../auth.jsx';
import { useLoad } from '../hooks.js';

export default function Login() {
  const { state } = useLocation();
  const codesOn = useLoad('/auth/code').data?.on;
  const [byCode, setByCode] = useState(false);
  const [sent, setSent] = useState(null);
  const [secondStep, setSecondStep] = useState(null);
  const { setUser } = useAuth();

  if (secondStep) {
    return (
      <AuthForm
        key="admin-code" title="Enter your login code" image="/images/pizza.jpg" endpoint="/auth/login/code" extra={{ token: secondStep.token }} submit="Log in"
        intro={`For your safety, staff accounts need a second step. We sent a 6-digit code to ${secondStep.sentTo}. It works for ${secondStep.minutes} minutes.`}
        footer={<p><button type="button" className="link" onClick={() => setSecondStep(null)}>Start again</button></p>}
      >
        <Field label="Code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} autoFocus />
      </AuthForm>
    );
  }

  if (byCode && sent) {
    return (
      <AuthForm
        key="code" title="Enter your code" image="/images/pizza.jpg" endpoint="/auth/code/login" extra={{ phone: sent.phone }} submit="Log in"
        intro={`We sent a 6-digit code to ${sent.phone}. It works for ${sent.minutes} minutes.`}
        footer={<p><button type="button" className="link" onClick={() => setSent(null)}>Use another number or get a new code</button></p>}
      >
        {sent.demoCode && <p className="demo-note" role="status">Demo text message: Your Tomato login code is {sent.demoCode}. Do not share it with anyone.</p>}
        <Field label="Code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} autoFocus />
      </AuthForm>
    );
  }
  if (byCode) {
    return (
      <AuthForm
        key="phone" title="Log in with a code" intro="For customers. We send a code to the mobile number on your account." image="/images/pizza.jpg"
        endpoint="/auth/code" submit="Send code" onResult={setSent}
        footer={<p><button type="button" className="link" onClick={() => setByCode(false)}>Log in with email and password</button></p>}
      >
        <Field label="Mobile number" name="phone" type="tel" inputMode="numeric" autoComplete="tel-national" pattern="[6-9][0-9]{9}" maxLength={10} hint="10 digits, without +91" />
      </AuthForm>
    );
  }
  return (
    <AuthForm
      key="password"
      title="Log in"
      intro="Customers, restaurants, delivery agents and admins all log in here."
      image="/images/pizza.jpg"
      endpoint="/auth/login"
      submit="Log in"
      onResult={(result) => (result.twoStep ? setSecondStep(result) : setUser(result))}
      footer={<>
        {codesOn && <p><button type="button" className="link" onClick={() => setByCode(true)}>Log in with a code sent to your phone</button></p>}
        <p><Link to="/forgot-password">Forgot your password?</Link></p>
        <p>New to Tomato? <Link to="/signup" state={state}>Create an account</Link></p>
        <p>Want to deliver? <Link to="/signup/agent">Apply as a delivery agent</Link></p>
      </>}
    >
      <Field label="Email" name="email" type="email" autoComplete="username" />
      <Field label="Password" name="password" type="password" autoComplete="current-password" />
    </AuthForm>
  );
}
