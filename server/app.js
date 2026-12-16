import { readFile } from 'node:fs/promises';
import express from 'express';
import { addressRoutes } from './addresses.js';
import { uploadDir } from './admin-catalog.js';
import { adminRoutes } from './admin.js';
import { agentRoutes } from './agent.js';
import { authRoutes, ensureAdmin, loadUser } from './auth.js';
import { ensureDatabase, query } from './db.js';
import { orderRoutes } from './orders.js';
import { restaurantRoutes } from './restaurants.js';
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
  app.use('/api/agent', agentRoutes);
  app.use('/api/restaurants', restaurantRoutes);
  app.use('/api/addresses', addressRoutes);
  app.use('/api/orders', orderRoutes);
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  app.use('/uploads', express.static(uploadDir, { fallthrough: false, maxAge: '1y', immutable: true, setHeaders: (res) => res.set('X-Content-Type-Options', 'nosniff') }));

  mountFrontend(app);

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = err.status ?? 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? 'Something went wrong. Please try again.' : err.message });
  });
  return app;
}
