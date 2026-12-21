import { LocateFixed } from 'lucide-react';
import { Suspense, lazy, useState } from 'react';
import { CITIES, currentPosition } from './geo.js';
import { useAction } from './hooks.js';

// Loaded only when a map is shown, because the map library is large.
const PinMap = lazy(() => import('./PinMap.jsx'));

/** Chooses a place on the map. `value` is null until the user has chosen one. */
export default function PinPicker({ label, hint = 'Move and zoom the map until the pin is on the building.', value, onChange }) {
  const [start] = useState(value);
  const [jumpTo, setJumpTo] = useState(null);
  const { busy, error, run } = useAction();
  return (
    <div className="pin-picker" role="group" aria-label={label}>
      <p><strong>{label}</strong></p>
      <p>{hint}</p>
      <Suspense fallback={<div className="map-frame"><p className="map" role="status">Loading map…</p></div>}>
        <PinMap start={start} jumpTo={jumpTo} onChange={onChange} />
      </Suspense>
      <button type="button" className="link locate" disabled={busy} onClick={() => run(async () => setJumpTo(await currentPosition()))}>
        <LocateFixed size={17} aria-hidden /> {busy ? 'Finding you…' : 'Use my current location'}
      </button>
      <p className="city-jump">Go to {CITIES.map((c) => <button key={c.slug} type="button" className="link" onClick={() => setJumpTo({ ...c.center })}>{c.name}</button>)}</p>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
