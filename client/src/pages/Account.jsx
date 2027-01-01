import { Link } from 'react-router-dom';
import Addresses from '../Addresses.jsx';
import { useAuth } from '../auth.jsx';
import ChangePassword from '../ChangePassword.jsx';
import Heading from '../Heading.jsx';
import YourData from '../YourData.jsx';
import Allergies from '../Allergies.jsx';
import Budget from '../Budget.jsx';
import LunchPlans from '../LunchPlans.jsx';
import YourYear from '../YourYear.jsx';
import { HiddenRestaurants } from '../Favourites.jsx';

export default function Account() {
  const { user } = useAuth();
  return (
    <>
      <Heading>Your account</Heading>
      <dl className="details">
        <dt>Name</dt><dd>{user.name}</dd>
        <dt>Email</dt><dd>{user.email}</dd>
        <dt>Mobile</dt><dd>{user.phone}</dd>
      </dl>
      <p className="account-links"><Link to="/wallet">Wallet and invites</Link> <Link to="/gold">Tomato Gold</Link> <Link to="/gift-cards">Gift cards</Link> <Link to="/dining">Table bookings</Link> <Link to={`/foodies/${user.id}`}>Your foodie profile</Link></p>
      {user.role === 'customer' && <YourYear />}
      {user.role === 'customer' && <Budget />}
      <section className="saved">
        <h2>Saved addresses</h2>
        <Addresses />
      </section>
      {user.role === 'customer' && <LunchPlans />}
      {user.role === 'customer' && <Allergies />}
      {user.role === 'customer' && <HiddenRestaurants />}
      <ChangePassword />
      {user.role === 'customer' && <YourData />}
    </>
  );
}
