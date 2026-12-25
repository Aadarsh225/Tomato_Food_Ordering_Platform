import L from 'leaflet';
import { useEffect } from 'react';
import { useLoad } from './hooks.js';
import { useLeaflet } from './leaflet.js';

const ordersText = (n) => `${n} ${n === 1 ? 'order' : 'orders'}`;

/** Shades each area; the busier, the darker. */
function BusyMap({ areas, cell }) {
  const { box, map, tilesFailed } = useLeaflet();
  const key = JSON.stringify(areas);
  useEffect(() => {
    if (!map) return undefined;
    const most = areas[0].orders;
    const half = cell / 2;
    const layer = L.featureGroup(areas.map((a) => L.rectangle([[a.lat - half, a.lng - half], [a.lat + half, a.lng + half]], {
      color: '#d8321f', weight: 1, fillColor: '#d8321f', fillOpacity: 0.15 + 0.5 * (a.orders / most),
    }).bindTooltip(`${a.area}: ${ordersText(a.orders)}`))).addTo(map);
    map.fitBounds(layer.getBounds(), { padding: [30, 30], maxZoom: 14, animate: false });
    return () => layer.remove();
  }, [map, key]);
  return (
    <div className="map-frame">
      <div ref={box} className="map" role="img" aria-label="Map of busy areas. The same areas are listed below it." />
      {tilesFailed && <p className="map-error" role="status">Some of the map could not load. Check your connection.</p>}
    </div>
  );
}

/** For an online agent: where orders came from in the last hour, so they can wait nearer. Refreshed every minute. */
export default function BusyAreas() {
  const { data, reload } = useLoad('/agent/busy-areas');
  useEffect(() => {
    const timer = setInterval(reload, 60_000);
    return () => clearInterval(timer);
  }, [reload]);
  if (!data) return null;
  const { areas, cell } = data;
  return (
    <section className="busy-areas">
      <h2>Where orders are coming from</h2>
      {areas.length ? (
        <>
          <p>Orders in your city in the last hour, by where the restaurants are. Darker means busier.</p>
          <BusyMap areas={areas} cell={cell} />
          <ul className="lines">{areas.map((a) => <li key={`${a.lat},${a.lng}`}><span className="grow">{a.area}</span><span className="amount">{ordersText(a.orders)}</span></li>)}</ul>
        </>
      ) : <p>No orders in your city in the last hour yet.</p>}
    </section>
  );
}
