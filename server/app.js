import { readFile } from 'node:fs/promises';
import express from 'express';
import { adminRoutes } from './admin.js';
import { authRoutes, ensureAdmin, loadUser } from './auth.js';
import { ensureDatabase, query } from './db.js';
import { seedIfEmpty } from './seed.js';

export async function prepareDatabase() {
  await ensureDatabase();
  await query(await readFile(new URL('./schema.sql', import.meta.url), 'utf8'));
  await seedIfEmpty();
  await ensureAdmin();
}

/** mountFrontend adds the page-serving middleware after the API routes. */
export function createApp(mountFrontend = () => {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use('/api', express.json({ limit: '100kb' }), loadUser);

  app.use('/api/auth', authRoutes);
  app.use('/api/admin', adminRoutes);
  app.get('/api/restaurants', async (req, res) => {
    const { rows } = await query(
      `SELECT id, name, cuisines, area, image, eta_minutes, cost_for_two, pure_veg, is_open
       FROM restaurants ORDER BY is_open DESC, id`,
    );
    res.json(rows);
  });
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  mountFrontend(app);

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = err.status ?? 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? 'Something went wrong. Please try again.' : err.message });
  });
  return app;
}
