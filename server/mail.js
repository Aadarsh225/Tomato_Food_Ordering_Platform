import nodemailer from 'nodemailer';

// Read when used, because tests set these after loading the app.
export const mailIsSetUp = () => Boolean(process.env.EMAIL_USER && process.env.EMAIL_PASSWORD);

export async function sendMail({ to, subject, text }) {
  const { EMAIL_HOST: host = 'smtp.gmail.com', EMAIL_PORT, EMAIL_USER: user, EMAIL_PASSWORD: pass } = process.env;
  const port = Number(EMAIL_PORT) || 465;
  // The password is never sent unencrypted, except to a mail server on this computer.
  const transport = nodemailer.createTransport({ host, port, secure: port === 465, requireTLS: port !== 465 && host !== '127.0.0.1', auth: { user, pass }, connectionTimeout: 15_000 });
  await transport.sendMail({ from: { name: 'Tomato', address: user }, to, subject, text });
}
