import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { approachTo, pathOf, pointAlong } from './geo.js';

const DEMO_STEP_MS = 1500;
const DEMO_MS = { toRestaurant: 25_000, toCustomer: 75_000 };
const GPS_STEP_MS = 4000;
// Sent again even when standing still, so the customer can tell the location is current.
const GPS_REPEAT_MS = 20_000;

/** Calls step one at a time until it returns false or stop() is called. */
function repeat(step, ms) {
  let timer;
  let stopped = false;
  const run = async () => {
    const more = await step();
    if (!stopped && more !== false) timer = setTimeout(run, ms);
  };
  run();
  return () => { stopped = true; clearTimeout(timer); };
}

/** Shares the agent's position for one delivery, from GPS or from a demo ride along the directions. */
export function useSharing(delivery, directions) {
  const { id, tracking } = delivery;
  const leg = delivery.status === 'picked_up' ? 'toCustomer' : 'toRestaurant';
  const [sharing, setSharing] = useState(null);
  const [position, setPosition] = useState(null);
  const [error, setError] = useState('');
  const followed = useRef(directions);
  useEffect(() => { followed.current = directions; });
  // A demo ride belongs to one leg, so picking up the order ends the ride to the restaurant.
  const mode = sharing?.mode === 'demo' && sharing.leg !== leg ? null : sharing?.mode ?? null;
  const stop = () => setSharing(null);
  const start = (next) => { setError(''); setSharing({ mode: next, leg }); };

  useEffect(() => {
    if (!mode) return;
    let active = true;
    const send = async (point) => {
      try {
        await api(`/agent/orders/${id}/location`, { method: 'PUT', body: point });
        if (active) { setPosition(point); setError(''); }
      } catch (err) {
        if (active) setError(err.message);
      }
    };
    let cleanUp;
    if (mode === 'demo') {
      const road = pathOf(tracking);
      const path = followed.current?.map(([lat, lng]) => ({ lat, lng })) ?? (leg === 'toCustomer' ? road : approachTo(road));
      const began = Date.now();
      cleanUp = repeat(async () => {
        const part = Math.min(1, (Date.now() - began) / DEMO_MS[leg]);
        await send(pointAlong(path, part));
        if (part < 1) return true;
        if (active) stop();
        return false;
      }, DEMO_STEP_MS);
    } else {
      let latest = null;
      let sent = null;
      let sentAt = 0;
      const watch = navigator.geolocation?.watchPosition(
        ({ coords }) => { latest = { lat: coords.latitude, lng: coords.longitude }; },
        (err) => {
          latest = null;
          if (err.code !== err.PERMISSION_DENIED) return setError('Your location could not be found. Still trying…');
          setError('Location is turned off for this site. Allow it in your browser settings, then try again.');
          stop();
        },
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 20_000 },
      );
      if (watch === undefined) { setError('This browser cannot share your location.'); stop(); }
      const stopSending = repeat(async () => {
        if (!latest || (latest === sent && Date.now() - sentAt < GPS_REPEAT_MS)) return;
        sent = latest;
        sentAt = Date.now();
        await send(latest);
      }, GPS_STEP_MS);
      cleanUp = () => { stopSending(); if (watch !== undefined) navigator.geolocation.clearWatch(watch); };
    }
    return () => { active = false; cleanUp(); };
  }, [mode, id, leg]);

  return { position, mode, error, start, stop };
}
