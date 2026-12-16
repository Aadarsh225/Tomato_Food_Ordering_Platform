import { Suspense, lazy } from 'react';

// Loaded only when a map is shown, because the map library is large.
const DeliveryMap = lazy(() => import('./DeliveryMap.jsx'));

/** Shows the restaurant, the customer, the road between them, and the agent once there is a position. */
export default function TrackMap(props) {
  return (
    <Suspense fallback={<div className="map-frame"><p className="map track" role="status">Loading map…</p></div>}>
      <DeliveryMap {...props} />
    </Suspense>
  );
}
