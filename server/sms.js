import { HttpError } from './errors.js';

// Text messages through MSG91's Flow API. Its template must use the variable ##otp## for the code.
export const smsIsOn = () => Boolean(process.env.MSG91_AUTH_KEY && process.env.MSG91_TEMPLATE_ID);

/** Sends a login code to a 10-digit Indian mobile number. */
export async function sendLoginCode(phone, code) {
  const failed = () => new HttpError(502, 'We could not send the text message. Try again in a minute, or log in with your email.');
  let reply;
  try {
    const res = await fetch(`${process.env.MSG91_API || 'https://control.msg91.com/api/v5'}/flow`, {
      method: 'POST',
      headers: { authkey: process.env.MSG91_AUTH_KEY, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ template_id: process.env.MSG91_TEMPLATE_ID, short_url: '0', recipients: [{ mobiles: `91${phone}`, otp: code }] }),
      signal: AbortSignal.timeout(10_000),
    });
    reply = res.ok ? await res.json() : null;
  } catch (error) {
    console.error('MSG91:', error.message);
    throw failed();
  }
  if (reply?.type !== 'success') {
    console.error('MSG91 refused the message:', reply?.message ?? 'no reply');
    throw failed();
  }
}
