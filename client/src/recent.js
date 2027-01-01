// Restaurants opened in this browser, newest first. Kept on the device only and cleared at logout,
// so someone else using the same phone does not see them.
const KEY = 'tomato.recent';
const MAX = 8;

export function recentlyViewed() {
  try {
    const ids = JSON.parse(localStorage.getItem(KEY));
    return Array.isArray(ids) ? ids.filter(Number.isInteger) : [];
  } catch {
    return [];
  }
}

export function rememberViewed(id) {
  try { localStorage.setItem(KEY, JSON.stringify([id, ...recentlyViewed().filter((x) => x !== id)].slice(0, MAX))); } catch { /* storage full or blocked: nothing to remember */ }
}

export const forgetViewed = () => { try { localStorage.removeItem(KEY); } catch { /* blocked */ } };
