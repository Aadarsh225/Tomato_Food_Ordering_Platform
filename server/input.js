export const text = (value) => (typeof value === 'string' ? value.trim() : '');

/** True for a value that fits an integer ID column. */
export const isId = (value) => /^\d{1,9}$/.test(String(value));
