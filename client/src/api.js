/** Fired when the server says the session has ended, for example after being blocked. */
export const SESSION_ENDED = 'tomato-session-ended';

/** Calls the API and returns its data. Throws an Error with a message fit to show the user. */
export async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body && { 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error('Could not reach Tomato. Check your connection and try again.');
  }
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (res.status === 401 && path !== '/auth/login') window.dispatchEvent(new Event(SESSION_ENDED));
  if (!res.ok) throw Object.assign(new Error(data?.error ?? 'Something went wrong. Please try again.'), { status: res.status });
  return data;
}
