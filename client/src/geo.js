import CITIES from './cities.json';
import { translate } from './lang.jsx';

// The server reads the same list, in server/geo.js. A place's city comes from its pin.
export { CITIES };
export const CITY_CENTER = CITIES[0].center;
export const cityOf = (place) => (place?.lat == null ? null
  : CITIES.find((c) => place.lat >= c.south && place.lat < c.north && place.lng >= c.west && place.lng < c.east)?.slug ?? null);
export const cityName = (slug) => translate(CITIES.find((c) => c.slug === slug)?.name ?? '');

export const hasPin = (place) => place?.lat != null && place?.lng != null;

/** Straight-line distance in kilometres, or null when either place has no pin. */
export function distanceKm(a, b) {
  if (!hasPin(a) || !hasPin(b)) return null;
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2
    + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 12_742 * Math.asin(Math.sqrt(h));
}

export const MINUTES_PER_KM = 3; // About 20 km/h, allowing for traffic and signals
// The same as the server: bicycles take half as long again, and only trips of up to 4 km.
export const BICYCLE_MAX_KM = 4;
export const rideMinutesPerKm = (vehicle) => MINUTES_PER_KM * (vehicle === 'Bicycle' ? 1.5 : 1);

/** A restaurant's delivery time to a place `km` away in a straight line (roads are about 1.3 times longer); the server's typical one without it. */
export const etaAt = (r, km) => (km == null || r.kitchen_minutes == null ? r.eta_minutes : r.kitchen_minutes + Math.round(km * 1.3 * MINUTES_PER_KM));

export const formatKm = (km) => (km < 0.95 ? `${Math.max(1, Math.round(km * 10)) * 100} m` : `${km.toFixed(1)} km`);

/** Asks the browser where this device is. Rejects with a message that can be shown as it is. */
export async function currentPosition() {
  if (!navigator.geolocation) throw new Error('This browser cannot share your location.');
  const { coords } = await new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, (err) => reject(new Error(err.code === err.PERMISSION_DENIED
      ? 'Location is turned off for this site. You can allow it in your browser settings.'
      : 'Your location could not be found. Please try again.')), { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 });
  });
  const { latitude: lat, longitude: lng } = coords;
  if (!cityOf({ lat, lng })) throw new Error(`You seem to be outside the cities Tomato delivers in: ${CITIES.map((c) => c.name).join(', ')}.`);
  return { lat, lng };
}

/** The path an order takes: the saved road, or a straight line when there is none. */
export const pathOf = ({ route, restaurant, home }) => (route ?? [[restaurant.lat, restaurant.lng], [home.lat, home.lng]])
  .map(([lat, lng]) => ({ lat, lng }));

const toPlaces = (points) => points.map(([lat, lng]) => ({ lat, lng }));
const pathKm = (path) => path.slice(1).reduce((sum, point, i) => sum + distanceKm(path[i], point), 0);

/** The point a fraction (0 to 1) of the way along a path. */
export function pointAlong(path, fraction) {
  let left = pathKm(path) * fraction;
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]];
    const km = distanceKm(a, b);
    if (left <= km && km > 0) {
      const part = left / km;
      return { lat: a.lat + (b.lat - a.lat) * part, lng: a.lng + (b.lng - a.lng) * part };
    }
    left -= km;
  }
  return path.at(-1);
}

/** The first `km` of a path, reversed: a believable way to arrive at its start. */
export function approachTo(path, km = 1.5) {
  const total = pathKm(path);
  const far = total > 0 ? Math.min(1, km / total) : 0;
  return Array.from({ length: 31 }, (_, i) => pointAlong(path, far * (1 - i / 30)));
}

/** Kilometres still to go for someone on or near the path. */
export function kmLeft(tracking, from) {
  // Roads are longer than a straight line, so allow for that when there is no route.
  if (!tracking.route) return distanceKm(from, tracking.home) * 1.3;
  const path = pathOf(tracking);
  let nearest = 0;
  path.forEach((point, i) => { if (distanceKm(from, point) < distanceKm(from, path[nearest])) nearest = i; });
  return distanceKm(from, path[nearest]) + pathKm(path.slice(nearest));
}

/** Where someone is along directions: the next step, how far it is, what is left, and how far off the road they are. */
export function progressAlong({ points, steps }, from) {
  const path = toPlaces(points);
  let nearest = 0;
  if (from) path.forEach((point, i) => { if (distanceKm(from, point) < distanceKm(from, path[nearest])) nearest = i; });
  const offRoad = from ? distanceKm(from, path[nearest]) : 0;
  const next = Math.max(0, steps.findIndex((step, i) => step.at > nearest || i === steps.length - 1));
  return {
    next,
    nextKm: offRoad + pathKm(path.slice(nearest, steps[next].at + 1)),
    leftKm: offRoad + pathKm(path.slice(nearest)),
    offRoad,
  };
}
