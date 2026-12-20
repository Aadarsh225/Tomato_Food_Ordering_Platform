import { query, transaction } from './db.js';
import { HttpError } from './errors.js';
import { indiaHour } from './incentives.js';

/** Hours in India. Tests change them to make a shift be on now. */
export const SHIFTS = [
  { key: 'lunch', label: 'Lunch', from: 12, to: 15 },
  { key: 'evening', label: 'Evening', from: 15, to: 19 },
  { key: 'dinner', label: 'Dinner', from: 19, to: 23 },
];
export const SHIFT_PLACES = 5;
const DAYS_AHEAD = 3;
// Any fixed number: it only has to be the same for every booking.
const BOOKING_LOCK = 755_002;
const TODAY = "(now() AT TIME ZONE 'Asia/Kolkata')::date";

/** The shift going on now, or null. */
export const shiftNow = (date = new Date()) => SHIFTS.find((s) => indiaHour(date) >= s.from && indiaHour(date) < s.to) ?? null;

/** SQL that is true when the agent has booked the shift going on now. `shift` is the placeholder holding its key. */
export const onShift = (agent, shift) => `EXISTS (SELECT 1 FROM agent_shifts s WHERE s.agent_id = ${agent} AND s.day = ${TODAY} AND s.shift = ${shift})`;

/** The next few days of shifts, with places left and the agent's own bookings. */
export async function shiftsFor(agentId) {
  const { rows: days } = await query(`SELECT to_char(${TODAY} + n, 'YYYY-MM-DD') AS day FROM generate_series(0, $1 - 1) n`, [DAYS_AHEAD]);
  const { rows: booked } = await query(
    `SELECT to_char(day, 'YYYY-MM-DD') AS day, shift, count(*)::int AS taken, bool_or(agent_id = $1) AS mine
     FROM agent_shifts WHERE day >= ${TODAY} GROUP BY day, shift`,
    [agentId],
  );
  const hour = indiaHour(new Date());
  return days.map(({ day }, i) => ({
    day,
    shifts: SHIFTS.map((s) => {
      const b = booked.find((x) => x.day === day && x.shift === s.key);
      return { ...s, places_left: SHIFT_PLACES - (b?.taken ?? 0), mine: Boolean(b?.mine), started: i === 0 && hour >= s.from, ended: i === 0 && hour >= s.to };
    }),
  }));
}

/** Finds a shift the agent can still book or cancel, or refuses. */
async function findShift(agentId, body) {
  const days = await shiftsFor(agentId);
  const shift = days.find((d) => d.day === body?.day)?.shifts.find((s) => s.key === body?.shift);
  if (!shift) throw new HttpError(400, `Choose a shift in the next ${DAYS_AHEAD} days.`);
  return shift;
}

export async function bookShift(agentId, body) {
  const shift = await findShift(agentId, body);
  if (shift.ended) throw new HttpError(409, 'This shift has ended.');
  await transaction(async (db) => {
    // One booking at a time, so two agents cannot take the last place.
    await db.query('SELECT pg_advisory_xact_lock($1)', [BOOKING_LOCK]);
    const { rows: [{ taken }] } = await db.query('SELECT count(*)::int AS taken FROM agent_shifts WHERE day = $1 AND shift = $2', [body.day, body.shift]);
    if (taken >= SHIFT_PLACES) throw new HttpError(409, 'This shift is full.');
    await db.query('INSERT INTO agent_shifts (agent_id, day, shift) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [agentId, body.day, body.shift]);
  });
}

export async function cancelShift(agentId, body) {
  const shift = await findShift(agentId, body);
  if (shift.started) throw new HttpError(409, 'This shift has started, so it can no longer be cancelled.');
  await query('DELETE FROM agent_shifts WHERE agent_id = $1 AND day = $2 AND shift = $3', [agentId, body.day, body.shift]);
}
