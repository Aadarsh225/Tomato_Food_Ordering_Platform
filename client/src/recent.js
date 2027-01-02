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

// The tip given on the last delivery order in this browser, so checkout can start with it. Also cleared at logout.
const TIP_KEY = 'tomato.tip';
export function usualTip(choices) {
  try {
    const amount = Number(localStorage.getItem(TIP_KEY));
    return choices.includes(amount) ? amount : 0;
  } catch {
    return 0;
  }
}
export const rememberTip = (amount) => { try { localStorage.setItem(TIP_KEY, String(amount)); } catch { /* blocked */ } };
export const forgetTip = () => { try { localStorage.removeItem(TIP_KEY); } catch { /* blocked */ } };
