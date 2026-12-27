import { readFile } from 'node:fs/promises';
import express from 'express';
import { addressRoutes } from './addresses.js';
import { adminRoutes } from './admin.js';
import { bannerRoutes } from './admin-reports.js';
import { cityPauseRoutes } from './city-pauses.js';
import { sharedTrackingRoutes } from './tracking.js';
import { agentRoutes } from './agent.js';
import { agentDocumentRoutes } from './documents.js';
import { sponsorEventRoutes } from './sponsored.js';
import { authRoutes, ensureAdmin, loadUser, requireRole } from './auth.js';
import { bookingRoutes } from './bookings.js';
import { diningBillRoutes } from './dining-bills.js';
import { chatRoutes } from './chat.js';
import { ensureDatabase, query } from './db.js';
import { HttpError } from './errors.js';
import { favouriteRoutes } from './favourites.js';
import { foodieRoutes } from './foodies.js';
import { inboxRoutes } from './inbox.js';
import { myDataRoutes } from './my-data.js';
import { kitchenRoutes } from './kitchen.js';
import { uploadDir } from './menu.js';
import { orderRoutes } from './orders.js';
import { lunchPlanRoutes } from './lunch-plans.js';
import { partnerRoutes } from './partners.js';
import { passwordResetRoutes } from './password-reset.js';
import { loginCodeRoutes } from './login-codes.js';
import { groupRoutes } from './groups.js';
import { razorpayIsSetUp } from './payments.js';
import { rescueRoutes } from './rescue.js';
import { restaurantRoutes } from './restaurants.js';
import { openAlertRoutes } from './open-alerts.js';
import { addCitySamples, addSampleOffers, addSampleOptions, pinSamples, seedIfEmpty } from './seed.js';
import { supportRoutes } from './support.js';
import { walletRoutes } from './wallet-routes.js';

export async function prepareDatabase() {
  await ensureDatabase();
  await query(await readFile(new URL('./schema.sql', import.meta.url), 'utf8'));
  await seedIfEmpty();
  await addCitySamples();
  await pinSamples();
  await addSampleOptions();
  await addSampleOffers();
  await ensureAdmin();
}

const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
};
// Not used in development, where Vite needs inline scripts.
const contentPolicy = "default-src 'self'; img-src 'self' data: https://tile.openstreetmap.org; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
// Razorpay's payment window needs its own script, frame and styles.
const paymentPolicy = contentPolicy.replace('https://tile.openstreetmap.org', '$& https://*.razorpay.com')
  + "; script-src 'self' https://checkout.razorpay.com; style-src 'self' 'unsafe-inline'; frame-src https://*.razorpay.com; connect-src 'self' https://*.razorpay.com";

function errorResponse(err) {
  if (err instanceof HttpError) return [err.status, err.message];
  if (err.status === 404) return [404, 'Not found'];
  if (err.status === 413) return [413, 'That is too large to send.'];
  // Postgres rejects text containing a null character.
  if ((err.status >= 400 && err.status < 500) || err.code === '22021') return [400, 'That request could not be understood.'];
  console.error(err);
  return [500, 'Something went wrong. Please try again.'];
}

/** mountFrontend adds the page-serving middleware after the API routes. */
export function createApp({ mountFrontend = () => {}, isDev = false } = {}) {
  const app = express();
  app.disable('x-powered-by');
  // Set when running behind one HTTPS proxy, so visitor addresses and secure cookies are correct.
  if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);
  app.use((req, res, next) => {
    res.set(securityHeaders);
    if (!isDev) res.set('Content-Security-Policy', razorpayIsSetUp() ? paymentPolicy : contentPolicy);
    next();
  });
  app.use('/api', express.json({ limit: '100kb' }), loadUser);

  app.use('/api/auth', authRoutes);
  app.use('/api/auth', passwordResetRoutes);
  app.use('/api/auth', loginCodeRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/agent/documents', requireRole('agent'), agentDocumentRoutes);
  app.use('/api/agent', agentRoutes);
  app.use('/api/kitchen', kitchenRoutes);
  app.use('/api/restaurants/:id/open-alert', openAlertRoutes);
  app.use('/api/restaurants', restaurantRoutes);
  app.use('/api/sponsored', sponsorEventRoutes);
  app.use('/api/addresses', addressRoutes);
  app.use('/api/chat', chatRoutes);
  app.use('/api/favourites', favouriteRoutes);
  app.use('/api/orders', orderRoutes);
  app.use('/api/lunch-plans', requireRole('customer'), lunchPlanRoutes);
  app.use('/api/groups', groupRoutes);
  app.use('/api/wallet', walletRoutes);
  app.use('/api/support', supportRoutes);
  app.use('/api/bookings', bookingRoutes);
  app.use('/api/dining-bills', diningBillRoutes);
  app.use('/api/foodies', foodieRoutes);
  app.use('/api/rescue', rescueRoutes);
  app.use('/api/partners', partnerRoutes);
  app.use('/api/notifications', inboxRoutes);
  app.use('/api/account', myDataRoutes);
  app.use('/api/banners', bannerRoutes);
  app.use('/api/city-pauses', cityPauseRoutes);
  app.use('/api/track', sharedTrackingRoutes);
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  app.use('/uploads', express.static(uploadDir, { fallthrough: false, maxAge: '1y', immutable: true }));

  mountFrontend(app);

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const [status, error] = errorResponse(err);
    res.status(status).json({ error });
  });
  return app;
}
