import './env.js';
import * as Sentry from '@sentry/node';

const dsn = process.env['SENTRY_DSN'];
const frontendDsn = process.env['SENTRY_FRONTEND_DSN'] || process.env['VITE_SENTRY_DSN'];
const nodeEnv = process.env['NODE_ENV'] ?? 'development';

if (dsn && !Sentry.isInitialized()) {
  Sentry.init({
    dsn,
    environment: process.env['SENTRY_ENVIRONMENT'] || nodeEnv,
    release: process.env['SENTRY_RELEASE'] || undefined,
    tracesSampleRate: nodeEnv === 'production' ? 0.1 : 1.0,
    integrations: frontendDsn
      ? [
          Sentry.serveTunnelIntegration({
            path: '/api/sentry-tunnel',
            allowedDsns: [frontendDsn],
          }),
        ]
      : [],
  });
}
