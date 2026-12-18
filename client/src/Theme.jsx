import { Download, Moon, Sun } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';

const systemDark = matchMedia('(prefers-color-scheme: dark)');
const chosen = () => localStorage.getItem('theme');
const current = () => chosen() || (systemDark.matches ? 'dark' : 'light');
export const applyTheme = () => { document.documentElement.dataset.theme = current(); };

/** Follows the device until the person picks a theme here. */
export function ThemeButton() {
  const [theme, setTheme] = useState(current);
  useEffect(() => {
    const follow = () => { applyTheme(); setTheme(current()); };
    systemDark.addEventListener('change', follow);
    return () => systemDark.removeEventListener('change', follow);
  }, []);
  const next = theme === 'dark' ? 'light' : 'dark';
  const choose = () => { localStorage.setItem('theme', next); applyTheme(); setTheme(next); };
  return (
    <button className="icon-button" onClick={choose} aria-label={`Switch to ${next} mode`} title={`Switch to ${next} mode`}>
      {theme === 'dark' ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
    </button>
  );
}

// Listened for from the start, because the browser can offer the install before React has drawn the page.
let installOffer = null;
const watchers = new Set();
const setOffer = (offer) => { installOffer = offer; watchers.forEach((tell) => tell()); };
addEventListener('beforeinstallprompt', (event) => { event.preventDefault(); setOffer(event); });
addEventListener('appinstalled', () => setOffer(null));
const watch = (tell) => { watchers.add(tell); return () => watchers.delete(tell); };

/** Shown only where the browser can install Tomato as an app. */
export function InstallButton() {
  const offer = useSyncExternalStore(watch, () => installOffer);
  if (!offer) return null;
  const install = async () => { await offer.prompt(); setOffer(null); };
  return (
    <button className="icon-button" onClick={install} aria-label="Install the Tomato app" title="Install the Tomato app">
      <Download aria-hidden="true" />
    </button>
  );
}
