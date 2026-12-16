import L from 'leaflet';
import { useEffect, useRef } from 'react';
import { pathOf } from './geo.js';
import { createMarker, useLeaflet } from './leaflet.js';

const GLIDE_MS = 1600;

/** Moves a marker smoothly. Returns a function that stops it where it is. */
function glide(marker, to) {
  const from = marker.getLatLng();
  // A long jump means updates were missed, so sliding across the city would be misleading.
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || from.distanceTo(to) > 1500) {
    marker.setLatLng(to);
    return () => {};
  }
  const began = performance.now();
  let frame = requestAnimationFrame(function step(now) {
    const part = Math.min(1, Math.max(0, (now - began) / GLIDE_MS));
    marker.setLatLng([from.lat + (to.lat - from.lat) * part, from.lng + (to.lng - from.lng) * part]);
    if (part < 1) frame = requestAnimationFrame(step);
  });
  return () => cancelAnimationFrame(frame);
}

/** `path` replaces the restaurant-to-customer road, for an agent following directions. */
export default function DeliveryMap({ tracking, agent, path }) {
  const { box, map, tilesFailed } = useLeaflet({ zoomSnap: 0.5 });
  const scooter = useRef(null);
  const bounds = useRef(null);
  const touched = useRef(false);
  const fit = () => map.fitBounds(bounds.current, { padding: [35, 55], maxZoom: 16, animate: false });

  // Once someone moves the map themselves, it stays where they put it.
  useEffect(() => {
    if (!map) return;
    const onTouch = () => { touched.current = true; };
    const element = map.getContainer();
    for (const event of ['pointerdown', 'wheel', 'keydown']) element.addEventListener(event, onTouch, { passive: true });
    return () => { for (const event of ['pointerdown', 'wheel', 'keydown']) element.removeEventListener(event, onTouch); };
  }, [map]);

  const { restaurant, home, route } = tracking;
  const key = JSON.stringify([restaurant, home, route?.length, path?.[0], path?.length]);
  useEffect(() => {
    if (!map) return;
    const line = L.polyline(path ?? pathOf(tracking), { className: 'route-line', interactive: false, dashArray: route || path ? null : '2 9' });
    const layer = L.featureGroup([line]).addTo(map);
    // Labels point away from each other, so they do not overlap on a short trip.
    const homeIsNorth = home.lat > restaurant.lat;
    createMarker({ ...restaurant, kind: 'restaurant', labelSide: homeIsNorth ? 'bottom' : 'top' }).addTo(layer);
    createMarker({ ...home, name: 'Delivery address', kind: 'home', labelSide: homeIsNorth ? 'top' : 'bottom' }).addTo(layer);
    bounds.current = (path ? line : layer).getBounds();
    if (scooter.current) bounds.current.extend(scooter.current.getLatLng());
    if (!touched.current) fit();
    return () => layer.remove();
  }, [map, key]);

  useEffect(() => {
    if (!map) return;
    if (!agent) { scooter.current?.remove(); scooter.current = null; return; }
    if (!bounds.current.contains(agent)) {
      bounds.current.extend(agent);
      if (!touched.current) fit();
    }
    if (scooter.current) return glide(scooter.current, agent);
    scooter.current = createMarker({ ...agent, name: 'Delivery agent', kind: 'rider' }).addTo(map);
  }, [map, agent?.lat, agent?.lng]);

  return (
    <div className="map-frame">
      <div ref={box} className="map track" role="region" aria-label="Map of this delivery" />
      {tilesFailed && <p className="map-error" role="status">Some of the map could not load. Check your connection.</p>}
    </div>
  );
}
