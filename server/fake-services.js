import { createHmac, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';

// Stand-ins for Razorpay and a mail server, used only by tests.

const listen = (server) => new Promise((resolve) => { server.listen(0, '127.0.0.1', () => resolve(server.address().port)); });

export async function startFakeRazorpay() {
  const orders = new Map();
  const payments = new Map();
  const fake = {
    payments, refunds: [], captures: [], isDown: false,
    /** Pretends the customer paid, and returns what Razorpay gives the browser. */
    pay(orderId, changes) {
      const id = `pay_${randomBytes(7).toString('hex')}`;
      payments.set(id, { id, order_id: orderId, amount: orders.get(orderId)?.amount, currency: 'INR', status: 'authorized', amount_refunded: 0, ...changes });
      return { paymentId: id, signature: createHmac('sha256', 'test-secret').update(`${orderId}|${id}`).digest('hex') };
    },
  };
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const reply = (status, data) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
    if (fake.isDown) return reply(500, { error: { description: 'down' } });
    if (req.headers.authorization !== `Basic ${Buffer.from('rzp_test_fake:test-secret').toString('base64')}`) return reply(401, { error: { description: 'bad key' } });
    const [, kind, id, action] = req.url.split('/');
    if (kind === 'orders' && !id) {
      const order = { id: `order_${randomBytes(7).toString('hex')}`, ...JSON.parse(body) };
      orders.set(order.id, order);
      return reply(200, order);
    }
    if (kind === 'orders') return reply(200, { items: [...payments.values()].filter((p) => p.order_id === id) });
    const payment = payments.get(id);
    if (!payment) return reply(404, { error: { description: 'no such payment' } });
    if (action === 'capture') { payment.status = 'captured'; fake.captures.push(id); }
    if (action === 'refund') { payment.amount_refunded = JSON.parse(body).amount; fake.refunds.push(id); }
    return reply(200, payment);
  });
  const port = await listen(server);
  Object.assign(process.env, { RAZORPAY_KEY_ID: 'rzp_test_fake', RAZORPAY_KEY_SECRET: 'test-secret', RAZORPAY_API: `http://127.0.0.1:${port}` });
  fake.close = () => { server.close(); server.closeAllConnections(); };
  return fake;
}

/** Accepts any login and keeps each email as text. */
export async function startFakeMail() {
  const emails = [];
  const server = createTcpServer((socket) => {
    let data = null;
    socket.on('error', () => {});
    socket.write('220 fake\r\n');
    socket.on('data', (chunk) => {
      for (const line of chunk.toString().split('\r\n').slice(0, -1)) {
        if (data !== null) {
          if (line === '.') { emails.push(data.replace(/=\n/g, '').replace(/=3D/g, '=')); data = null; socket.write('250 ok\r\n'); } else data += `${line}\n`;
        } else if (line.startsWith('EHLO')) socket.write('250-fake\r\n250 AUTH PLAIN\r\n');
        else if (line.startsWith('AUTH')) socket.write('235 ok\r\n');
        else if (line === 'DATA') { data = ''; socket.write('354 go\r\n'); } else if (line === 'QUIT') socket.end('221 bye\r\n');
        else socket.write('250 ok\r\n');
      }
    });
  });
  const port = await listen(server);
  Object.assign(process.env, { EMAIL_HOST: '127.0.0.1', EMAIL_PORT: String(port), EMAIL_USER: 'tomato@example.com', EMAIL_PASSWORD: 'x' });
  return { emails, close: () => server.close() };
}

/** Stands in for MSG91 and keeps each text message it is asked to send. */
export async function startFakeSms() {
  const fake = { messages: [], isDown: false };
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const reply = (status, data) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
    if (fake.isDown) return reply(500, { type: 'error', message: 'down' });
    if (req.url !== '/flow' || req.headers.authkey !== 'test-sms-key') return reply(401, { type: 'error', message: 'bad key' });
    fake.messages.push(JSON.parse(body));
    return reply(200, { type: 'success', message: 'sent' });
  });
  const port = await listen(server);
  Object.assign(process.env, { MSG91_AUTH_KEY: 'test-sms-key', MSG91_TEMPLATE_ID: 'test-template', MSG91_ALERT_TEMPLATE_ID: 'test-alert-template', MSG91_API: `http://127.0.0.1:${port}` });
  fake.close = () => { server.close(); server.closeAllConnections(); };
  return fake;
}
