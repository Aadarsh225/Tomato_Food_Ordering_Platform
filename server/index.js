import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { ensureDatabase, query } from './db.js';
import { seedIfEmpty } from './seed.js';

const isDev = process.argv.includes('--dev');
const port = Number(process.env.PORT) || 5000;
// Only this computer can connect unless HOST is set.
const host = process.env.HOST || '127.0.0.1';
const root = fileURLToPath(new URL('..', import.meta.url));

await ensureDatabase();
await query(await readFile(new URL('./schema.sql', import.meta.url), 'utf8'));
await seedIfEmpty();

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));

app.get('/api/restaurants', async (req, res) => {
  const { rows } = await query(
    `SELECT id, name, cuisines, area, image, eta_minutes, cost_for_two, pure_veg, is_open
     FROM restaurants ORDER BY is_open DESC, id`,
  );
  res.json(rows);
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

if (isDev) {
  const { createServer: createVite } = await import('vite');
  const vite = await createVite({ root, server: { middlewareMode: true }, appType: 'spa' });
  app.use(vite.middlewares);
} else {
  app.use(express.static(`${root}/dist`));
  app.get('/{*path}', (req, res) => res.sendFile('index.html', { root: `${root}/dist` }));
}

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status ?? 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Something went wrong. Please try again.' : err.message });
});

createServer(app).listen(port, host, () => console.log(`Tomato is running at http://localhost:${port}`));
