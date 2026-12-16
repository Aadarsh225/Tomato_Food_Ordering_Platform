const ROUTING_URL = 'https://router.project-osrm.org';
const MAX_SAVED = 200;
const saved = new Map();

const round = (n, places) => Number(n.toFixed(places));
// About 10 metres of precision: enough to find the road, without sending the exact building.
const pair = ({ lat, lng }) => `${round(lng, 4)},${round(lat, 4)}`;

function readPoints(coordinates) {
  const points = coordinates?.map(([lng, lat]) => [round(lat, 5), round(lng, 5)]);
  if (!points || points.length < 2 || !points.flat().every(Number.isFinite)) throw new Error('no usable route');
  return points;
}

const turns = {
  left: 'Turn left', right: 'Turn right', 'sharp left': 'Turn sharp left', 'sharp right': 'Turn sharp right',
  'slight left': 'Keep left', 'slight right': 'Keep right', straight: 'Go straight', uturn: 'Make a U-turn',
};

/** One instruction in words. `arrival` is what to say at the end. */
export function describeStep({ maneuver, name }, arrival) {
  const { type, modifier, exit } = maneuver;
  if (type === 'arrive') return arrival;
  const onto = name ? ` onto ${name}` : '';
  if (type === 'depart') return name ? `Start on ${name}` : 'Start';
  if (type === 'roundabout' || type === 'rotary') return `At the roundabout, take ${exit ? `exit ${exit}` : 'your exit'}${onto}`;
  if (modifier === 'uturn' || !['new name', 'continue'].includes(type)) return `${turns[modifier] ?? 'Continue'}${onto}`;
  return modifier && modifier !== 'straight' && type === 'continue' ? `${turns[modifier] ?? 'Continue'}${onto}` : `Continue${onto}`;
}

/**
 * The road between two places: its points, and where each step starts among them. Returns null
 * when ROUTING_URL is empty, which turns routing off so that no pins leave the server.
 */
export async function findRoute(from, to) {
  const base = process.env.ROUTING_URL ?? ROUTING_URL;
  if (!base) return null;
  const url = `${base}/route/v1/driving/${pair(from)};${pair(to)}?overview=full&geometries=geojson&steps=true`;
  if (saved.has(url)) return saved.get(url);

  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`status ${res.status}`);
  const route = (await res.json()).routes?.[0];
  const points = readPoints(route?.geometry?.coordinates);
  // Each step begins at the next point along the road that matches its first point.
  let at = 0;
  const steps = (route.legs?.[0]?.steps ?? []).map((step) => {
    const [lat, lng] = readPoints(step.geometry?.coordinates)[0];
    const found = points.findIndex((p, i) => i >= at && p[0] === lat && p[1] === lng);
    if (found >= 0) at = found;
    return { maneuver: step.maneuver, name: step.name, at: step.maneuver.type === 'arrive' ? points.length - 1 : at };
  // Leaving a roundabout is already part of the instruction for entering it.
  }).filter((step) => !/^exit (roundabout|rotary)$/.test(step.maneuver.type));

  const result = { points, steps };
  if (saved.size >= MAX_SAVED) saved.delete(saved.keys().next().value);
  saved.set(url, result);
  return result;
}
