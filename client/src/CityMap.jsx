import L from 'leaflet';
import { useEffect, useRef } from 'react';
import { createMarker, useLeaflet } from './leaflet.js';

/** Shows restaurants, and `home` when there is one. */
export default function CityMap({ restaurants, home, selectedId, onSelect }) {
  const { box, map, tilesFailed } = useLeaflet();
  const markers = useRef(new Map());
  const select = useRef(onSelect);
  useEffect(() => { select.current = onSelect; });

  // Redrawn only when the places change, so choosing one does not move the map.
  const key = JSON.stringify([restaurants.map((r) => [r.id, r.lat, r.lng, r.name, r.is_open]), home && [home.lat, home.lng, home.label]]);
  useEffect(() => {
    if (!map) return;
    const layer = L.featureGroup().addTo(map);
    for (const r of restaurants) {
      const marker = createMarker({ ...r, kind: r.is_open ? 'restaurant' : 'restaurant closed' }, () => select.current(r.id));
      markers.current.set(r.id, marker.addTo(layer));
    }
    if (home) createMarker({ ...home, name: home.label, kind: 'home' }).addTo(layer);
    if (layer.getLayers().length) map.fitBounds(layer.getBounds(), { padding: [45, 45], maxZoom: 15, animate: false });
    return () => { layer.remove(); markers.current.clear(); };
  }, [map, key]);

  useEffect(() => {
    for (const [id, marker] of markers.current) marker.getElement()?.classList.toggle('selected', id === selectedId);
  }, [map, key, selectedId]);

  return (
    <div className="map-frame">
      <div ref={box} className="map large" role="region" aria-label="Map of restaurants" />
      {tilesFailed && <p className="map-error" role="status">Some of the map could not load. Check your connection.</p>}
    </div>
  );
}
