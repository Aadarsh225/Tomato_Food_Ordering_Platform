import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createApp, prepareDatabase } from './app.js';
import { startLive } from './live.js';

const isDev = process.argv.includes('--dev');
const port = Number(process.env.PORT) || 5000;
// Only this computer can connect unless HOST is set.
const host = process.env.HOST || '127.0.0.1';
const root = fileURLToPath(new URL('..', import.meta.url));

await prepareDatabase();

let vite;
if (isDev) {
  const { createServer: createVite } = await import('vite');
  vite = await createVite({ root, server: { middlewareMode: true }, appType: 'spa' });
}

const app = createApp((app) => {
  if (vite) {
    app.use(vite.middlewares);
  } else {
    app.use(express.static(`${root}/dist`));
    app.get('/{*path}', (req, res) => res.sendFile('index.html', { root: `${root}/dist` }));
  }
});

const server = createServer(app);
startLive(server);
server.listen(port, host, () => console.log(`Tomato is running at http://localhost:${port}`));
