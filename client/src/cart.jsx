import { createContext, use, useEffect, useState } from 'react';
import { api } from './api.js';

const STORAGE_KEY = 'tomato-cart';
export const MAX_QUANTITY = 20;
export const MAX_DISH_NOTE = 80;
// groupToken is set when the cart holds everyone's dishes from a group order.
const emptyCart = { restaurantId: null, restaurantName: '', items: [], couponCode: '', groupToken: null };

/** Tells cart lines apart: the same dish with other choices is a separate line. */
export const lineKey = ({ id, size = null, addons = [], spice = null }) => JSON.stringify([id, size, [...addons].sort(), spice]);
export const choicesText = ({ size, addons = [], spice }) => [size, spice, ...addons].filter(Boolean).join(', ');

const CartContext = createContext(null);
export const useCart = () => use(CartContext);

function loadCart() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return Array.isArray(saved?.items) ? { ...emptyCart, ...saved } : emptyCart;
  } catch {
    return emptyCart;
  }
}

/** The cart holds dishes from one restaurant and is kept in this browser. */
export function CartProvider({ children }) {
  const [cart, setCart] = useState(loadCart);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cart));
    } catch { /* Storage can be full or turned off; the cart still works until the page closes. */ }
  }, [cart]);

  // Follow changes made in another tab.
  useEffect(() => {
    const onStorage = (event) => { if (event.key === STORAGE_KEY) setCart(loadCart()); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const quantityOf = (key) => cart.items.find((item) => lineKey(item) === key)?.quantity ?? 0;

  function setQuantity(key, quantity) {
    setCart((current) => {
      const items = current.items
        .map((item) => (lineKey(item) === key ? { ...item, quantity: Math.min(quantity, MAX_QUANTITY) } : item))
        .filter((item) => item.quantity > 0);
      return items.length ? { ...current, items } : emptyCart;
    });
  }

  /** Adds one of a dish. `price` includes its choices. */
  function add(restaurant, { id, name, price, is_veg, is_egg = false, size = null, addons = [], spice = null }) {
    const item = { id, name, price, is_veg, is_egg, size, addons, spice, quantity: 1 };
    const key = lineKey(item);
    const fresh = { ...emptyCart, restaurantId: restaurant.id, restaurantName: restaurant.name, items: [item] };
    if (!cart.items.length) setCart(fresh);
    else if (cart.restaurantId === restaurant.id && quantityOf(key)) setQuantity(key, quantityOf(key) + 1);
    else if (cart.restaurantId === restaurant.id) setCart({ ...cart, items: [...cart.items, item] });
    else if (confirm(`Your cart has dishes from ${cart.restaurantName}. Replace them with this dish from ${restaurant.name}?`)) setCart(fresh);
  }

  const value = {
    cart,
    count: cart.items.reduce((sum, item) => sum + item.quantity, 0),
    quantityOf,
    setQuantity,
    setNote: (key, note) => setCart((current) => ({ ...current, items: current.items.map((item) => (lineKey(item) === key ? { ...item, note } : item)) })),
    add,
    replace: (restaurant, items, groupToken = null) => setCart({ ...emptyCart, restaurantId: restaurant.id, restaurantName: restaurant.name, items, groupToken }),
    setCoupon: (couponCode) => setCart((current) => ({ ...current, couponCode })),
    clear: () => setCart(emptyCart),
  };
  return <CartContext value={value}>{children}</CartContext>;
}

export const toOrder = (cart) => ({
  restaurantId: cart.restaurantId,
  items: cart.items.map(({ id, size, addons, quantity, note, spice = null }) => ({ id, size, addons, quantity, note: note?.trim() || null, spice })),
  couponCode: cart.couponCode,
  groupToken: cart.groupToken ?? undefined,
});

/** The server's bill for the cart, with the delivery fee for one saved address when its ID is given. `bill` is null whenever it does not match the current cart. */
export function useBill(cart, addressId, tip = 0, useWallet = false, scheduledFor = null, pickup = false) {
  const [result, setResult] = useState({});
  const [attempt, setAttempt] = useState(0);
  const order = toOrder(cart);
  // Notes do not change the price, so typing one does not fetch the bill again.
  const key = JSON.stringify({ ...order, items: order.items.map(({ note, ...item }) => item), addressId, tip, useWallet, scheduledFor, pickup });

  useEffect(() => {
    if (!cart.items.length) return;
    let stale = false;
    api('/orders/quote', { method: 'POST', body: JSON.parse(key) })
      .then((bill) => { if (!stale) setResult({ key, bill }); })
      // Trying again only helps when the connection or the server failed, not when the order cannot be made.
      .catch((err) => { if (!stale) setResult({ key, error: err.message, canRetry: !(err.status < 500) }); });
    return () => { stale = true; };
  }, [key, attempt]);

  return {
    bill: result.key === key ? result.bill : null,
    // Shown while the next bill loads, so the page does not jump.
    lastBill: result.bill ?? null,
    error: result.key === key ? result.error : '',
    canRetry: result.canRetry,
    reload: () => setAttempt((n) => n + 1),
  };
}
