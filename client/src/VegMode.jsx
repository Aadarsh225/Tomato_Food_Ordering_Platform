import { Leaf } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { translate as t } from './lang.jsx';

// Kept on this device, like the theme, so it also works before logging in.
const KEY = 'veg-mode';
const EGG_KEY = 'veg-mode-egg';
const watchers = new Set();
const watch = (tell) => { watchers.add(tell); return () => watchers.delete(tell); };
const stored = (key) => () => localStorage.getItem(key) === '1';
const store = (key) => (value) => {
  if (value) localStorage.setItem(key, '1');
  else localStorage.removeItem(key);
  watchers.forEach((tell) => tell());
};

/** Veg mode hides non-veg dishes, and restaurants without a veg dish, across the app. Egg dishes are hidden too, unless egg is fine. */
export function useVegMode() {
  return [useSyncExternalStore(watch, stored(KEY)), store(KEY)];
}
export function useEggOk() {
  return [useSyncExternalStore(watch, stored(EGG_KEY)), store(EGG_KEY)];
}
/** The query that asks the server for veg mode: '', 'veg=1', or 'veg=egg' when egg is fine. */
export function useVegQuery() {
  const [on] = useVegMode();
  const [egg] = useEggOk();
  return on ? (egg ? 'veg=egg' : 'veg=1') : '';
}
/** Whether a dish shows in veg mode. */
export const passesVegMode = (dish, on, egg) => !on || dish.is_veg || (egg && dish.is_egg);

export function VegModeSwitch() {
  const [on, set] = useVegMode();
  const [egg, setEgg] = useEggOk();
  return (
    <>
      <button className="chip veg-switch" role="switch" aria-checked={on} onClick={() => set(!on)}>
        <Leaf size={16} aria-hidden /> {t('Veg mode')}
      </button>
      {on && <button className="chip egg-switch" role="switch" aria-checked={egg} onClick={() => setEgg(!egg)}>{t('Egg is fine')}</button>}
    </>
  );
}
