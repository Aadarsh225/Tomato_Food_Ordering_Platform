import { Link, useLocation } from 'react-router-dom';
import AuthForm, { Field } from '../AuthForm.jsx';

export default function Login() {
  const { state } = useLocation();
  return (
    <AuthForm
      title="Log in"
      intro="Customers, restaurants, delivery agents and admins all log in here."
      image="/images/pizza.jpg"
      endpoint="/auth/login"
      submit="Log in"
      footer={<>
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
