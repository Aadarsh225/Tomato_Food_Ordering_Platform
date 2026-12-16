import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef, useState } from 'react';
import { CITY_CENTER } from './geo.js';

/** Draws a street map inside the element given `box`. `map` is null until it is ready. */
export function useLeaflet(options) {
  const box = useRef(null);
  const [map, setMap] = useState(null);
  const [tilesFailed, setTilesFailed] = useState(false);
  useEffect(() => {
    const created = L.map(box.current, { center: CITY_CENTER, zoom: 12, minZoom: 11, ...options });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      // OpenStreetMap refuses requests that do not say which site they come from.
      referrerPolicy: 'strict-origin-when-cross-origin',
    }).on('tileerror', () => setTilesFailed(true)).on('tileload', () => setTilesFailed(false)).addTo(created);
    setMap(created);
    return () => { created.remove(); setMap(null); };
  }, []);
  return { box, map, tilesFailed };
}

const scooter = '<svg viewBox="0 0 24 24"><circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="15" cy="5" r="1"/><path d="M12 17.5V14l-3-3 4-3 2 3h2"/></svg>';

/** A marker drawn with CSS. The name is added as text, never as HTML. */
export function createMarker({ lat, lng, name, kind, labelSide = kind === 'home' ? 'bottom' : 'top' }, onSelect) {
  const label = document.createElement('span');
  label.textContent = name;
  const isRider = kind === 'rider';
  const marker = L.marker([lat, lng], {
    icon: L.divIcon({ className: `map-marker ${kind}`, iconSize: isRider ? [40, 40] : [26, 26], html: isRider ? scooter : '' }),
    keyboard: Boolean(onSelect), interactive: Boolean(onSelect), zIndexOffset: { rider: 2000, home: 1000 }[kind] ?? 0,
  });
  // A marker that cannot be chosen always shows its name. The agent moves, so a label would get in the way.
  if (!isRider) marker.bindTooltip(label, { permanent: !onSelect, direction: labelSide, offset: [0, labelSide === 'bottom' ? 14 : -14] });
  return marker.on('add', () => {
    const element = marker.getElement();
    element.setAttribute('aria-label', name);
    if (!onSelect) return;
    element.addEventListener('click', onSelect);
    element.addEventListener('keydown', (event) => {
      if (!['Enter', ' '].includes(event.key)) return;
      event.preventDefault();
      onSelect();
    });
  });
}
