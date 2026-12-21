import { HttpError } from './errors.js';

import CITIES from '../client/src/cities.json' with { type: 'json' };

// The cities Tomato serves, shared with the browser. A place's city comes from its pin.
export { CITIES };
const inside = (c, lat, lng) => lat >= c.south && lat < c.north && lng >= c.west && lng < c.east;
export const cityOf = (place) => (place?.lat == null ? null : CITIES.find((c) => inside(c, place.lat, place.lng))?.slug ?? null);
export const cityName = (slug) => CITIES.find((c) => c.slug === slug)?.name;
export const isCity = (slug) => CITIES.some((c) => c.slug === slug);
/** SQL for the city of a pin, from the same list. */
export const citySql = (lat, lng) => `CASE ${CITIES.map((c) => `WHEN ${lat} >= ${c.south} AND ${lat} < ${c.north} AND ${lng} >= ${c.west} AND ${lng} < ${c.east} THEN '${c.slug}'`).join(' ')} END`;
const SERVED = CITIES.map((c) => c.name).join(', ').replace(/, ([^,]*)$/, ' and $1');

/** Reads a map pin, which must be inside one of the cities. */
export function readPin(body, outside = `That pin is outside the cities Tomato delivers in: ${SERVED}.`) {
  const { lat, lng } = body ?? {};
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new HttpError(400, 'Put the pin on the map.');
  if (!cityOf({ lat, lng })) throw new HttpError(400, outside);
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
