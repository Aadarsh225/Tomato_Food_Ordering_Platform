import Addresses from '../Addresses.jsx';
import { useAuth } from '../auth.jsx';

export default function Account() {
  const { user } = useAuth();
  return (
    <>
      <h1>Your account</h1>
      <dl className="details">
        <dt>Name</dt><dd>{user.name}</dd>
        <dt>Email</dt><dd>{user.email}</dd>
        <dt>Mobile</dt><dd>{user.phone}</dd>
      </dl>
      <section className="saved">
        <h2>Saved addresses</h2>
        <Addresses />
      </section>
    </>
  );
}
