import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { CITIES } from '../geo.js';
import AuthForm, { Field } from '../AuthForm.jsx';

export default function Signup({ role }) {
  const { state } = useLocation();
  const [params] = useSearchParams();
  const isAgent = role === 'agent';
  return (
    <AuthForm
      title={isAgent ? 'Deliver with Tomato' : 'Create your account'}
      intro={isAgent ? 'An admin reviews each application before you can take orders.' : undefined}
      image={isAgent ? '/images/wrap.jpg' : '/images/salad.jpg'}
      endpoint="/auth/signup"
      extra={{ role }}
      submit={isAgent ? 'Send application' : 'Create account'}
      footer={<>
        <p>Already have an account? <Link to="/login" state={state}>Log in</Link></p>
        {isAgent
          ? <p>Here to order food? <Link to="/signup">Create a customer account</Link></p>
          : <p>Want to deliver? <Link to="/signup/agent">Apply as a delivery agent</Link></p>}
        <p>Own a restaurant? <Link to="/partner">Add it to Tomato</Link></p>
      </>}
    >
      <Field label="Full name" name="name" autoComplete="name" minLength={2} maxLength={80} />
      <Field label="Email" name="email" type="email" autoComplete="username" maxLength={200} />
      <Field label="Mobile number" name="phone" type="tel" inputMode="numeric" autoComplete="tel-national"
        pattern="[6-9][0-9]{9}" title="10-digit Indian mobile number" hint="10 digits, without +91" />
      {isAgent && (
        <label className="field">
          <span>Vehicle</span>
          <select name="vehicle" required defaultValue="">
            <option value="" disabled>Choose one</option>
            <option>Bicycle</option><option>Scooter</option><option>Motorcycle</option>
          </select>
        </label>
      )}
      {isAgent && (
        <label className="field">
          <span>City you will deliver in</span>
          <select name="city" required defaultValue="">
            <option value="" disabled>Choose one</option>
            {CITIES.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
          </select>
        </label>
      )}
      <Field label="Password" name="password" type="password" autoComplete="new-password" minLength={8} maxLength={128} hint="At least 8 characters" />
      {!isAgent && <Field label="Invite code (optional)" name="invite" required={false} maxLength={20} autoComplete="off" defaultValue={params.get('invite') ?? ''} hint="From a friend who uses Tomato" />}
    </AuthForm>
  );
}
