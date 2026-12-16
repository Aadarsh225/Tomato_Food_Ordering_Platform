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
