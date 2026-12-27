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
/** Large orders are booked at least this far ahead, so the kitchen can plan for them. */
export const LARGE_NOTICE = 2 * 60 * MINUTE;
/** Keeps a slot valid while the customer finishes the checkout page. */
const GRACE = 10 * MINUTE;

export const isTime = (value) => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
/** Opening and closing times as HH:MM, for saving. Both missing means open all day. */
export function readHours(body) {
  const { opens_at = '00:00', closes_at = '00:00' } = body ?? {};
  if (!isTime(opens_at) || !isTime(closes_at)) throw new HttpError(400, 'Enter opening and closing times.');
  return [opens_at, closes_at];
}
/** Late night fees are charged from 11 pm to 5 am in India. */
export const isLateNight = (now = Date.now()) => !isWithinHours(((now + INDIA) % DAY) / MINUTE, '05:00', '23:00');

/** True while a restaurant takes orders: its switch is on, it is within its hours and it has not paused. Needs the restaurant as `r`. */
export const IN_HOURS = "(r.is_open AND open_at(r.opens_at, r.closes_at, (now() AT TIME ZONE 'Asia/Kolkata')::time) AND NOT (now() AT TIME ZONE 'Asia/Kolkata')::date = ANY(r.closed_dates))";
/** The restaurant's coming closed days as YYYY-MM-DD, for a query on `r`. */
export const CLOSED_DATES = "array(SELECT to_char(d, 'YYYY-MM-DD') FROM unnest(r.closed_dates) d WHERE d >= (now() AT TIME ZONE 'Asia/Kolkata')::date ORDER BY d) AS closed_dates"
export const OPEN_NOW = `(${IN_HOURS} AND NOT coalesce(r.paused_until > now(), false))`;
/** Riding minutes for one straight-line km: roads are about 1.3 times longer, at about 20 km/h. The order page uses the same. */
export const RIDE_MINUTES_PER_KM = 3.9;
/** The ride assumed when the customer's place is not known, and inside the time a restaurant sets for itself. */
export const TYPICAL_RIDE = Math.round(3 * RIDE_MINUTES_PER_KM);
export const rideMinutes = (km) => (km === null || km === undefined ? TYPICAL_RIDE : Math.round(km * RIDE_MINUTES_PER_KM));
/** Kitchen time, from order placed to picked up: learned from recent orders, else the restaurant's set delivery time less a typical ride. Needs `r`. */
export const KITCHEN = `greatest(5, coalesce(r.learned_kitchen, r.eta_minutes - ${TYPICAL_RIDE}))`;
const BUSY = 'CASE WHEN r.busy_until > now() THEN r.busy_minutes ELSE 0 END';
/** The delivery time for a typical distance, and the kitchen part alone, both with a busy kitchen's extra minutes. */
export const ETA = `${KITCHEN} + ${BUSY} + ${TYPICAL_RIDE} AS eta_minutes, ${KITCHEN} + ${BUSY} AS kitchen_minutes`;
// Bicycles ride at about 13 km/h, so they take half as long again, and are only given short trips.
export const VEHICLES = ['Bicycle', 'Scooter', 'Motorcycle'];
export const BICYCLE_SLOWER = 1.5;
export const BICYCLE_MAX_KM = 4;
/** SQL: true when the agent `u` may deliver the order `o`. A bicycle needs a known trip of BICYCLE_MAX_KM or less. */
export const vehicleFits = (u, o) => `(${u}.vehicle IS DISTINCT FROM 'Bicycle' OR ${o}.distance_km <= ${BICYCLE_MAX_KM})`;
/** The usual time for the order `o`: the kitchen's, plus the ride for its distance unless it is takeaway, slower once a bicycle has it. Needs `r`. */
export const orderEta = (o) => `${KITCHEN} + CASE WHEN ${o}.pickup THEN 0 ELSE round(coalesce(${o}.distance_km, 3) * ${RIDE_MINUTES_PER_KM}
  * CASE WHEN (SELECT v.vehicle FROM users v WHERE v.id = ${o}.agent_id) = 'Bicycle' THEN ${BICYCLE_SLOWER} ELSE 1 END)::int END`;
/** When a paused restaurant takes orders again, or null. */
export const PAUSED_UNTIL = 'CASE WHEN r.paused_until > now() THEN r.paused_until END AS paused_until';
/** Opening hours as `HH:MM`, for a query on `r`. */
export const HOURS = `to_char(r.opens_at, 'HH24:MI') AS opens_at, to_char(r.closes_at, 'HH24:MI') AS closes_at, ${CLOSED_DATES}`;

/** The India date of a moment, as YYYY-MM-DD. */
const indiaDay = (time) => new Date(time + INDIA).toISOString().slice(0, 10);
const minutesOf = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
/** The same rule as open_at() in schema.sql, for a minute of the day in India. */
export function isWithinHours(minute, opens = '00:00', closes = '00:00') {
  const [from, to] = [minutesOf(opens), minutesOf(closes)];
  return from === to || (from < to ? minute >= from && minute < to : minute >= from || minute < to);
}

/**
 * Half-hour delivery times that can be booked, as ISO strings. The kitchen must be able to
 * start within the restaurant's hours.
 */
export function openSlots({ eta_minutes: etaMinutes, opens_at, closes_at, closed_dates = [] }, now = Date.now(), notice = NOTICE) {
  const slots = [];
  const lastDay = Math.floor((now + INDIA) / DAY) + DAYS - 1;
  for (let time = Math.ceil((now + etaMinutes * MINUTE + notice) / STEP) * STEP; Math.floor((time + INDIA) / DAY) <= lastDay; time += STEP) {
    const timeOfDay = (time + INDIA) % DAY;
    const startMinute = ((time - etaMinutes * MINUTE + INDIA) % DAY) / MINUTE;
    if (timeOfDay >= OPENS && timeOfDay <= CLOSES && isWithinHours(startMinute, opens_at, closes_at) && !closed_dates.includes(indiaDay(time))) slots.push(new Date(time).toISOString());
  }
  return slots;
}

/** Checks a chosen delivery time and works out when the kitchen can start. Both are null for "as soon as possible". */
export function readSlot(value, restaurant, now = Date.now(), notice = NOTICE) {
  if (value === undefined || value === null) return { scheduledFor: null, startsAt: null };
  if (!openSlots(restaurant, now, notice - GRACE).includes(value)) throw new HttpError(409, 'This delivery time is no longer available. Choose another one.');
  return { scheduledFor: value, startsAt: new Date(Date.parse(value) - restaurant.eta_minutes * MINUTE).toISOString() };
}

// Tables can be booked for lunch or dinner up to a week ahead, at least an hour from now.
const TABLE_FIRST = 11 * 60;
const TABLE_LAST = 22.5 * 60;
const TABLE_DAYS = 7;
const TABLE_NOTICE = 60 * MINUTE;
/** Half-hour arrival times within the restaurant's hours, as ISO strings. */
export function tableSlots({ opens_at, closes_at, closed_dates = [] }, now = Date.now(), notice = TABLE_NOTICE) {
  const slots = [];
  const lastDay = Math.floor((now + INDIA) / DAY) + TABLE_DAYS - 1;
  for (let time = Math.ceil((now + notice) / STEP) * STEP; Math.floor((time + INDIA) / DAY) <= lastDay; time += STEP) {
    const minute = ((time + INDIA) % DAY) / MINUTE;
    if (minute >= TABLE_FIRST && minute <= TABLE_LAST && isWithinHours(minute, opens_at, closes_at) && !closed_dates.includes(indiaDay(time))) slots.push(new Date(time).toISOString());
  }
  return slots;
}
/** Checks a chosen arrival time, allowing for the minutes spent filling in the form. */
export function readTableSlot(value, restaurant, now = Date.now()) {
  if (!tableSlots(restaurant, now, TABLE_NOTICE - GRACE).includes(value)) throw new HttpError(409, 'This time is no longer available. Choose another one.');
  return value;
}
