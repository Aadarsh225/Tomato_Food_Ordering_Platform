import { HttpError } from './errors.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const STEP = 30 * MINUTE;
const INDIA = 5.5 * 60 * MINUTE;
// The first and last delivery times of a day, and how many days can be booked including today.
const OPENS = 10 * 60 * MINUTE;
const CLOSES = 22.5 * 60 * MINUTE;
const DAYS = 3;
/** Beyond the restaurant's usual delivery time, so it can prepare. */
const NOTICE = 30 * MINUTE;
/** Keeps a slot valid while the customer finishes the checkout page. */
const GRACE = 10 * MINUTE;

/** Half-hour delivery times that can be booked, as ISO strings. */
export function openSlots(etaMinutes, now = Date.now(), notice = NOTICE) {
  const slots = [];
  const lastDay = Math.floor((now + INDIA) / DAY) + DAYS - 1;
  for (let time = Math.ceil((now + etaMinutes * MINUTE + notice) / STEP) * STEP; Math.floor((time + INDIA) / DAY) <= lastDay; time += STEP) {
    const timeOfDay = (time + INDIA) % DAY;
    if (timeOfDay >= OPENS && timeOfDay <= CLOSES) slots.push(new Date(time).toISOString());
  }
  return slots;
}

/** Checks a chosen delivery time and works out when the kitchen can start. Both are null for "as soon as possible". */
export function readSlot(value, etaMinutes, now = Date.now()) {
  if (value === undefined || value === null) return { scheduledFor: null, startsAt: null };
  if (!openSlots(etaMinutes, now, NOTICE - GRACE).includes(value)) throw new HttpError(409, 'This delivery time is no longer available. Choose another one.');
  return { scheduledFor: value, startsAt: new Date(Date.parse(value) - etaMinutes * MINUTE).toISOString() };
}
