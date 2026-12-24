import { HttpError } from './errors.js';

// Text messages through MSG91's Flow API. Its template must use the variable ##otp## for the code.
export const smsIsOn = () => Boolean(process.env.MSG91_AUTH_KEY && process.env.MSG91_TEMPLATE_ID);

// Emergency alerts use a second template, with ##name##, ##phone## and ##place## for the agent's name, mobile number and location.
export const alertTextsOn = () => Boolean(process.env.MSG91_AUTH_KEY && process.env.MSG91_ALERT_TEMPLATE_ID);

/** Sends one Flow template to the recipients. True when MSG91 accepted it; never throws. */
async function sendFlow(templateId, recipients) {
  let reply;
  try {
    const res = await fetch(`${process.env.MSG91_API || 'https://control.msg91.com/api/v5'}/flow`, {
      method: 'POST',
      headers: { authkey: process.env.MSG91_AUTH_KEY, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ template_id: templateId, short_url: '0', recipients }),
      signal: AbortSignal.timeout(10_000),
    });
    reply = res.ok ? await res.json() : null;
  } catch (error) {
    console.error('MSG91:', error.message);
    return false;
  }
  if (reply?.type !== 'success') console.error('MSG91 refused the message:', reply?.message ?? 'no reply');
  return reply?.type === 'success';
}

/** Sends a login code to a 10-digit Indian mobile number. */
export async function sendLoginCode(phone, code) {
  if (!await sendFlow(process.env.MSG91_TEMPLATE_ID, [{ mobiles: `91${phone}`, otp: code }])) {
    throw new HttpError(502, 'We could not send the text message. Try again in a minute, or log in with your email.');
  }
}

/** Texts an emergency alert to 10-digit Indian mobile numbers. True when MSG91 accepted it. */
export const sendAlertTexts = (phones, { name, phone, place }) =>
  sendFlow(process.env.MSG91_ALERT_TEMPLATE_ID, phones.map((to) => ({ mobiles: `91${to}`, name, phone, place })));
