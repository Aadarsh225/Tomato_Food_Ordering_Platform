import { useEffect, useRef } from 'react';
import { CITIES, CITY_CENTER } from './geo.js';
import { useLeaflet } from './leaflet.js';

const round = (n) => Math.round(n * 1e6) / 1e6;

/** A map that moves under a fixed pin, so it works by touch, mouse and arrow keys alike. `jumpTo` moves it to a place. */
export default function PinMap({ start, jumpTo, onChange }) {
  const { box, map, tilesFailed } = useLeaflet({
    center: start ?? CITY_CENTER, zoom: start ? 17 : 13, minZoom: 12, scrollWheelZoom: 'center', touchZoom: 'center', doubleClickZoom: 'center',
    maxBounds: [[Math.min(...CITIES.map((c) => c.south)), Math.min(...CITIES.map((c) => c.west))], [Math.max(...CITIES.map((c) => c.north)), Math.max(...CITIES.map((c) => c.east))]], maxBoundsViscosity: 1,
  });
  const report = useRef(onChange);
  useEffect(() => { report.current = onChange; });

  useEffect(() => {
    if (!map) return;
    const first = map.getCenter();
    let moved = false;
    const onMove = () => {
      const center = map.getCenter();
      // Zooming or resizing without moving the map is not choosing a place.
      moved ||= center.distanceTo(first) > 5;
      if (moved) report.current({ lat: round(center.lat), lng: round(center.lng) });
    };
    map.on('moveend', onMove);
    return () => map.off('moveend', onMove);
  }, [map]);

  useEffect(() => {
    if (!map || !jumpTo) return;
    map.setView(jumpTo, 17, { animate: false });
    report.current({ lat: round(jumpTo.lat), lng: round(jumpTo.lng) });
  }, [map, jumpTo]);

  return (
    <div className="map-frame">
      <div ref={box} className="map" role="region" aria-label="Map. Use the arrow keys to move it under the pin." />
      <svg className="fixed-pin" viewBox="0 0 34 44" aria-hidden><path d="M17 43C10 32 2 26 2 16a15 15 0 0 1 30 0c0 10-8 16-15 27Z" /><circle cx="17" cy="16" r="5.5" /></svg>
      {tilesFailed && <p className="map-error" role="status">Some of the map could not load. Check your connection.</p>}
    </div>
  );
}
