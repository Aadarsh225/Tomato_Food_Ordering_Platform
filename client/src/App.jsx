import { useState } from 'react';
import { BrowserRouter, Link, Outlet, Route, Routes } from 'react-router-dom';
import { AuthProvider, CustomerArea, GuestOnly, RequireRole, homeFor, useAuth } from './auth.jsx';
import { CartProvider, useCart } from './cart.jsx';
import { LiveConnection } from './live.jsx';
import Account from './pages/Account.jsx';
import AdminOrders from './pages/AdminOrders.jsx';
import AdminAgents from './pages/AdminAgents.jsx';
import AgentHome from './pages/AgentHome.jsx';
import Cart from './pages/Cart.jsx';
import Checkout from './pages/Checkout.jsx';
import Home from './pages/Home.jsx';
import Login from './pages/Login.jsx';
import { OrderDetails, OrderList } from './pages/Orders.jsx';
import Restaurant from './pages/Restaurant.jsx';
import Signup from './pages/Signup.jsx';

function Layout() {
  const { user, logout } = useAuth();
  const { count, clear } = useCart();
  const [error, setError] = useState('');
  const onLogout = () => { setError(''); logout().then(clear).catch((err) => setError(err.message)); };
  return (
    <>
      <header className="topbar wrap">
        <Link className="brand" to={homeFor(user)}><img src="/tomato.svg" alt="" />tomato</Link>
        <nav aria-label="Account">
          {homeFor(user) === '/' && <Link to="/cart">Cart{count > 0 && ` (${count})`}</Link>}
          {user?.role === 'customer' && <><Link to="/orders">Orders</Link><Link to="/account">{user.name.split(' ')[0]}</Link></>}
          {user?.role === 'agent' && <span className="role">Delivery agent</span>}
          {user?.role === 'admin' && <><Link to="/admin">Orders</Link><Link to="/admin/agents">Agents</Link></>}
          {user
            ? <button className="link" onClick={onLogout}>Log out</button>
            : <><Link to="/login">Log in</Link><Link className="button" to="/signup">Sign up</Link></>}
        </nav>
      </header>
      {error && <p className="wrap error" role="alert">{error}</p>}
      <main className="wrap"><Outlet /></main>
    </>
  );
}

function NotFound() {
  return <div className="notice"><h1>Page not found</h1><Link to="/">Go to the home page</Link></div>;
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <LiveConnection />
        <CartProvider>
        <Routes>
          <Route element={<Layout />}>
            <Route element={<CustomerArea />}>
              <Route index element={<Home />} />
              <Route path="restaurants/:id" element={<Restaurant />} />
              <Route path="cart" element={<Cart />} />
            </Route>
            <Route element={<GuestOnly />}>
              <Route path="login" element={<Login />} />
              <Route path="signup" element={<Signup key="customer" role="customer" />} />
              <Route path="signup/agent" element={<Signup key="agent" role="agent" />} />
            </Route>
            <Route element={<RequireRole role="customer" />}>
              <Route path="account" element={<Account />} />
              <Route path="checkout" element={<Checkout />} />
              <Route path="orders" element={<OrderList />} />
              <Route path="orders/:id" element={<OrderDetails />} />
            </Route>
            <Route element={<RequireRole role="agent" />}><Route path="agent" element={<AgentHome />} /></Route>
            <Route element={<RequireRole role="admin" />}>
              <Route path="admin" element={<AdminOrders />} />
              <Route path="admin/agents" element={<AdminAgents />} />
            </Route>
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
        </CartProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
