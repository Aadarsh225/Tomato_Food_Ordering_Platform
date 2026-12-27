import { useEffect, useState } from 'react';
import { BrowserRouter, Link, NavLink, Outlet, Route, Routes, useLocation, useNavigationType } from 'react-router-dom';
import { AuthProvider, CustomerArea, GuestOnly, RequireRole, homeFor, useAuth } from './auth.jsx';
import { CartProvider, useCart } from './cart.jsx';
import Heading from './Heading.jsx';
import Inbox from './Inbox.jsx';
import { LiveConnection } from './live.jsx';
import Notifications from './Notifications.jsx';
import OrderBar from './OrderBar.jsx';
import { PlaceProvider } from './place.jsx';
import { InstallButton, ThemeButton } from './Theme.jsx';
import Account from './pages/Account.jsx';
import AdminOrders from './pages/AdminOrders.jsx';
import AdminCoupons from './pages/AdminCoupons.jsx';
import { AdminBanners, AdminReports } from './pages/AdminReports.jsx';
import AdminAnnouncements from './pages/AdminAnnouncements.jsx';
import AdminActivity from './pages/AdminActivity.jsx';
import AdminTeam, { StaffAccount } from './pages/AdminTeam.jsx';
import AdminPayouts from './pages/AdminPayouts.jsx';
import AdminSponsored from './pages/AdminSponsored.jsx';
import AgentDocuments from './pages/AgentDocuments.jsx';
import HelpAlerts from './HelpAlerts.jsx';
import AdminCustomers from './pages/AdminCustomers.jsx';
import AdminDashboard from './pages/AdminDashboard.jsx';
import AdminRestaurant from './pages/AdminRestaurant.jsx';
import AdminRestaurants from './pages/AdminRestaurants.jsx';
import AdminAgents from './pages/AdminAgents.jsx';
import AgentEarnings from './pages/AgentEarnings.jsx';
import AgentShifts from './pages/AgentShifts.jsx';
import AgentHome from './pages/AgentHome.jsx';
import Cart from './pages/Cart.jsx';
import Checkout from './pages/Checkout.jsx';
import { KitchenAccount, KitchenComplaints, KitchenHistory, KitchenMenu, KitchenReviews } from './pages/KitchenPages.jsx';
import KitchenOrders from './pages/KitchenOrders.jsx';
import { Collection } from './pages/Collections.jsx';
import { Dining, KitchenBills, KitchenBookings, PayBill } from './pages/Dining.jsx';
import Foodie from './pages/Foodie.jsx';
import GiftCards from './pages/GiftCards.jsx';
import { AdminApplications, KitchenPayouts, Partner } from './pages/Partners.jsx';
import Home from './pages/Home.jsx';
import Invoice from './pages/Invoice.jsx';
import Login from './pages/Login.jsx';
import KitchenInsights from './pages/KitchenInsights.jsx';
import { OrderDetails, OrderList, SharedTracking } from './pages/Orders.jsx';
import Group from './pages/Group.jsx';
import { ForgotPassword, ResetPassword } from './pages/ResetPassword.jsx';
import Restaurant from './pages/Restaurant.jsx';
import Signup from './pages/Signup.jsx';
import { AdminSupport, OrderHelp } from './pages/Support.jsx';
import { Gold, Wallet } from './pages/Wallet.jsx';
import { LangButton, translate as t, useLang } from './lang.jsx';

/** New pages start at the top. Going back keeps the browser's own scroll position. */
function useScrollToTop() {
  const { pathname } = useLocation();
  const type = useNavigationType();
  useEffect(() => { if (type !== 'POP') window.scrollTo(0, 0); }, [pathname]);
}

function Layout() {
  useScrollToTop();
  const { user, logout } = useAuth();
  const { count, clear } = useCart();
  const { lang } = useLang();
  const [error, setError] = useState('');
  const onLogout = () => { setError(''); logout().then(clear).catch((err) => setError(err.message)); };
  return (
    <>
      <a className="skip" href="#content">{t('Skip to content')}</a>
      <header className="topbar wrap">
        <Link className="brand" to={homeFor(user)}><img src="/tomato.svg" alt="" /><span className="brand-name">tomato</span></Link>
        <nav aria-label="Account">
          <InstallButton />
          <ThemeButton />
          {homeFor(user) === '/' && <LangButton />}
          {homeFor(user) === '/' && <Link to="/cart">{t('Cart')}{count > 0 && ` (${count})`}</Link>}
          {user?.role === 'customer' && <><Link className="wide-only" to="/dining">{t('Dining')}</Link><Link className="wide-only" to="/gold">{t('Gold')}</Link><Link className="wide-only" to="/wallet">{t('Wallet')}</Link><Link to="/orders">{t('Orders')}</Link><Link className="account" to="/account">{user.name.split(' ')[0]}</Link></>}
          {user?.role === 'agent' && (user.status === 'active'
            ? <><NavLink to="/agent" end>Orders</NavLink><NavLink className="wide-only" to="/agent/shifts">Shifts</NavLink><NavLink to="/agent/earnings">Earnings</NavLink><NavLink className="wide-only" to="/agent/documents">Documents</NavLink></>
            : <span className="role">Delivery agent</span>)}
          {user?.role === 'restaurant' && <span className="role">{user.restaurant_id ? 'Kitchen staff' : 'Restaurant'}</span>}
          {user?.role === 'admin' && <span className="role">Admin</span>}
          {user?.role === 'support' && <span className="role">Support</span>}
          {user && <Inbox key={user.id} />}
          {user
            ? <button className="link" onClick={onLogout}>{t('Log out')}</button>
            : <><Link className="wide-only" to="/partner">{t('Add restaurant')}</Link><Link to="/login">{t('Log in')}</Link><Link className="button" to="/signup">{t('Sign up')}</Link></>}
        </nav>
      </header>
      {error && <p className="wrap error" role="alert">{error}</p>}
      <Notifications />
      {/* A new language draws the page again from the start. */}
      <main key={lang} className="wrap" id="content" tabIndex={-1}><Outlet /></main>
      {user?.role === 'customer' && <OrderBar key={user.id} />}
    </>
  );
}

function AdminLayout() {
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';
  return (
    <>
      <nav className="admin-nav" aria-label="Admin">
        <NavLink to="/admin" end>Orders</NavLink>
        {isAdmin && <NavLink to="/admin/dashboard">Dashboard</NavLink>}
        <NavLink to="/admin/support">Help requests</NavLink>
        {isAdmin && <>
          <NavLink to="/admin/applications">Applications</NavLink>
          <NavLink to="/admin/restaurants">Restaurants</NavLink>
          <NavLink to="/admin/agents">Agents</NavLink>
        </>}
        <NavLink to="/admin/customers">Customers</NavLink>
        {isAdmin && <>
          <NavLink to="/admin/coupons">Coupons</NavLink>
          <NavLink to="/admin/banners">Banners</NavLink>
          <NavLink to="/admin/announcements">Announcements</NavLink>
          <NavLink to="/admin/payouts">Payouts</NavLink>
          <NavLink to="/admin/sponsored">Sponsored</NavLink>
          <NavLink to="/admin/reports">Reports</NavLink>
          <NavLink to="/admin/activity">Activity</NavLink>
          <NavLink to="/admin/team">Team</NavLink>
        </>}
        <NavLink to="/admin/me">Your account</NavLink>
      </nav>
      <HelpAlerts />
      <Outlet />
    </>
  );
}

function KitchenLayout() {
  // Staff logins have restaurant_id; the owner's does not.
  const isOwner = !useAuth().user.restaurant_id;
  return (
    <>
      <nav className="admin-nav" aria-label="Restaurant">
        <NavLink to="/kitchen" end>Orders</NavLink>
        <NavLink to="/kitchen/bookings">Table bookings</NavLink>
        {isOwner && <NavLink to="/kitchen/bills">Dining bills</NavLink>}
        <NavLink to="/kitchen/menu">Menu</NavLink>
        <NavLink to="/kitchen/history">Past orders</NavLink>
        {isOwner && <>
          <NavLink to="/kitchen/insights">Insights</NavLink>
          <NavLink to="/kitchen/payouts">Payouts</NavLink>
          <NavLink to="/kitchen/reviews">Reviews</NavLink>
          <NavLink to="/kitchen/complaints">Complaints</NavLink>
        </>}
        <NavLink to="/kitchen/account">Account</NavLink>
      </nav>
      <Outlet />
    </>
  );
}

function NotFound() {
  return <div className="notice"><Heading>Page not found</Heading><Link to="/">Go to the home page</Link></div>;
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <LiveConnection />
        <PlaceProvider>
        <CartProvider>
        <Routes>
          <Route element={<Layout />}>
            <Route element={<CustomerArea />}>
              <Route index element={<Home />} />
              <Route path="restaurants/:id" element={<Restaurant />} />
              <Route path="cart" element={<Cart />} />
              <Route path="collections/:slug" element={<Collection />} />
            </Route>
            <Route element={<GuestOnly />}>
              <Route path="login" element={<Login />} />
              <Route path="forgot-password" element={<ForgotPassword />} />
              <Route path="signup" element={<Signup key="customer" role="customer" />} />
              <Route path="signup/agent" element={<Signup key="agent" role="agent" />} />
            </Route>
            <Route path="reset-password" element={<ResetPassword />} />
            <Route path="foodies/:id" element={<Foodie />} />
            <Route path="track/:token" element={<SharedTracking />} />
            <Route path="partner" element={<Partner />} />
            <Route element={<RequireRole role="customer" />}>
              <Route path="account" element={<Account />} />
              <Route path="wallet" element={<Wallet />} />
              <Route path="gold" element={<Gold />} />
              <Route path="dining" element={<Dining />} />
              <Route path="restaurants/:id/pay" element={<PayBill />} />
              <Route path="gift-cards" element={<GiftCards />} />
              <Route path="checkout" element={<Checkout />} />
              <Route path="group/:token" element={<Group />} />
              <Route path="orders" element={<OrderList />} />
              <Route path="orders/:id" element={<OrderDetails />} />
              <Route path="orders/:id/invoice" element={<Invoice />} />
              <Route path="orders/:id/help" element={<OrderHelp />} />
            </Route>
            <Route element={<RequireRole role="agent" />}><Route path="agent" element={<AgentHome />} /><Route path="agent/shifts" element={<AgentShifts />} /><Route path="agent/earnings" element={<AgentEarnings />} /><Route path="agent/documents" element={<AgentDocuments />} /></Route>
            <Route path="kitchen" element={<RequireRole role="restaurant" />}>
              <Route element={<KitchenLayout />}>
                <Route index element={<KitchenOrders />} />
                <Route path="bookings" element={<KitchenBookings />} />
                <Route path="bills" element={<KitchenBills />} />
                <Route path="menu" element={<KitchenMenu />} />
                <Route path="history" element={<KitchenHistory />} />
                <Route path="insights" element={<KitchenInsights />} />
                <Route path="payouts" element={<KitchenPayouts />} />
                <Route path="reviews" element={<KitchenReviews />} />
                <Route path="complaints" element={<KitchenComplaints />} />
                <Route path="account" element={<KitchenAccount />} />
              </Route>
            </Route>
            <Route path="admin" element={<RequireRole role={['admin', 'support']} />}>
              <Route element={<AdminLayout />}>
                <Route index element={<AdminOrders />} />
                <Route path="support" element={<AdminSupport />} />
                <Route path="customers" element={<AdminCustomers />} />
                <Route path="me" element={<StaffAccount />} />
              </Route>
              <Route element={<RequireRole role="admin" />}><Route element={<AdminLayout />}>
                <Route path="dashboard" element={<AdminDashboard />} />
                <Route path="applications" element={<AdminApplications />} />
                <Route path="restaurants" element={<AdminRestaurants />} />
                <Route path="restaurants/:id" element={<AdminRestaurant />} />
                <Route path="agents" element={<AdminAgents />} />
                <Route path="coupons" element={<AdminCoupons />} />
                <Route path="banners" element={<AdminBanners />} />
                <Route path="announcements" element={<AdminAnnouncements />} />
                <Route path="reports" element={<AdminReports />} />
                <Route path="payouts" element={<AdminPayouts />} />
                <Route path="sponsored" element={<AdminSponsored />} />
                <Route path="activity" element={<AdminActivity />} />
                <Route path="team" element={<AdminTeam />} />
              </Route></Route>
            </Route>
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
        </CartProvider>
        </PlaceProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
