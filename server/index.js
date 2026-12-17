import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createApp, prepareDatabase } from './app.js';
import { startDispatch } from './dispatch.js';
import { startLive } from './live.js';
import { startPayments } from './payments.js';

const isDev = process.argv.includes('--dev');
const port = Number(process.env.PORT) || 5000;
// Only this computer can connect unless HOST is set.
const host = process.env.HOST || '127.0.0.1';
const root = fileURLToPath(new URL('..', import.meta.url));

/** Explains the usual start-up problems instead of printing a stack trace. */
function explainAndExit(err) {
  // A refused connection can arrive as a group of errors, one per network address.
  const code = err.code ?? err.errors?.[0]?.code;
  const help = {
    ECONNREFUSED: 'PostgreSQL is not running, or PGHOST and PGPORT in .env are wrong.',
    '28P01': 'PostgreSQL refused the login. Check PGUSER and PGPASSWORD in .env.',
    EADDRINUSE: `Port ${port} is already in use. Stop the other program or change PORT in .env.`,
  }[code];
  console.error(help ? `Tomato could not start. ${help}` : err);
  process.exit(1);
}

await prepareDatabase().catch(explainAndExit);

let vite;
if (isDev) {
  const { createServer: createVite } = await import('vite');
  vite = await createVite({ root, server: { middlewareMode: true }, appType: 'spa' });
}

const mountFrontend = (app) => {
  if (vite) {
    app.use(vite.middlewares);
  } else {
    app.use(express.static(`${root}/dist`));
    app.get('/{*path}', (req, res) => res.sendFile('index.html', { root: `${root}/dist` }));
  }
};

const server = createServer(createApp({ mountFrontend, isDev }));
server.on('error', explainAndExit);
startLive(server);
startDispatch();
startPayments();
server.listen(port, host, () => console.log(`Tomato is running at http://localhost:${port}`));
