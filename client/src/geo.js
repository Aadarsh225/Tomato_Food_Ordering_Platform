// The server enforces the same limits, in server/geo.js.
export const CITY = { south: 20.17, north: 20.45, west: 85.68, east: 85.97 };
export const CITY_CENTER = { lat: 20.318, lng: 85.827 };

export const hasPin = (place) => place?.lat != null && place?.lng != null;

/** Straight-line distance in kilometres, or null when either place has no pin. */
export function distanceKm(a, b) {
  if (!hasPin(a) || !hasPin(b)) return null;
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2
    + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 12_742 * Math.asin(Math.sqrt(h));
}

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
  if (lat < CITY.south || lat > CITY.north || lng < CITY.west || lng > CITY.east) {
    throw new Error('You seem to be outside Bhubaneswar. Tomato delivers only inside the city.');
  }
  return { lat, lng };
}
