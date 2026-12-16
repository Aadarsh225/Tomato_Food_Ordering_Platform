const MAX_KEYS = 10_000;

/** Counts events per key in memory and reports when a key has reached its limit. */
export function createLimiter(max, windowMs) {
  const entries = new Map();

  function current(key) {
    const entry = entries.get(key);
    if (entry && entry.until <= Date.now()) entries.delete(key);
    return entries.get(key);
  }

  return {
    isReached: (key) => (current(key)?.count ?? 0) >= max,
    add(key) {
      const entry = current(key);
      if (entry) { entry.count += 1; return; }
      // Drop only the oldest key, so a flood of new keys cannot reset everyone's count.
      if (entries.size >= MAX_KEYS) entries.delete(entries.keys().next().value);
      entries.set(key, { count: 1, until: Date.now() + windowMs });
    },
    undo(key) { const entry = current(key); if (entry) entry.count -= 1; },
    clear: (key) => entries.delete(key),
  };
}
