import { HttpError } from './errors.js';

// Tomato serves one city. The browser uses the same limits, from client/src/geo.js.
const CITY = { south: 20.17, north: 20.45, west: 85.68, east: 85.97 };

/** Reads a map pin, which must be inside the city. */
export function readPin(body, outside = 'That pin is outside Bhubaneswar. Tomato delivers only inside the city.') {
  const { lat, lng } = body ?? {};
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new HttpError(400, 'Put the pin on the map.');
  if (lat < CITY.south || lat > CITY.north || lng < CITY.west || lng > CITY.east) {
    throw new HttpError(400, outside);
  }
  return [lat, lng];
}

/** Straight-line distance in kilometres, or null when either place has no pin. */
export function distanceKm(a, b) {
  if (a?.lat == null || b?.lat == null) return null;
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2
    + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 12_742 * Math.asin(Math.sqrt(h));
}
