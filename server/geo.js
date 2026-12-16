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
