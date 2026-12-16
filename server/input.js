import { HttpError } from './errors.js';

export const text = (value) => (typeof value === 'string' ? value.trim() : '');

/** True for a value that fits an integer ID column. */
export const isId = (value) => ['string', 'number'].includes(typeof value) && /^\d{1,9}$/.test(String(value));

export function readText(value, label, min, max) {
  const result = text(value);
  if (result.length < min) throw new HttpError(400, `Enter ${label}.`);
  if (result.length > max) throw new HttpError(400, `Keep ${label} under ${max + 1} characters.`);
  return result;
}

export function readInt(value, label, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) throw new HttpError(400, `${label} must be a whole number from ${min} to ${max}.`);
  return value;
}
