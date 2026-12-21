import { Leaf } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { translate as t } from './lang.jsx';

// Kept on this device, like the theme, so it also works before logging in.
const KEY = 'veg-mode';
const watchers = new Set();
const watch = (tell) => { watchers.add(tell); return () => watchers.delete(tell); };
const isOn = () => localStorage.getItem(KEY) === '1';

/** Veg mode hides non-veg dishes, and restaurants without a veg dish, across the app. */
export function useVegMode() {
  const on = useSyncExternalStore(watch, isOn);
  const set = (value) => {
    if (value) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
    watchers.forEach((tell) => tell());
  };
  return [on, set];
}

export function VegModeSwitch() {
  const [on, set] = useVegMode();
  return (
    <button className="chip veg-switch" role="switch" aria-checked={on} onClick={() => set(!on)}>
      <Leaf size={16} aria-hidden /> {t('Veg mode')}
    </button>
  );
}
