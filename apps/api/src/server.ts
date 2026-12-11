import './instrument.js';
import { buildApiServer } from './app.js';

async function start(): Promise<void> {
  const port = Number(process.env['PORT'] ?? 4000);
  const host = process.env['HOST'] ?? '0.0.0.0';

  const { app } = await buildApiServer({
    databaseUrl: process.env['DATABASE_URL'] || undefined,
    clerkSecretKey: process.env['CLERK_SECRET_KEY'] || undefined,
    clerkPublishableKey:
      process.env['CLERK_PUBLISHABLE_KEY'] || process.env['VITE_CLERK_PUBLISHABLE_KEY'] || undefined,
    appOrigin: process.env['APP_ORIGIN'] || undefined,
    sentryDsn: process.env['SENTRY_DSN'] || undefined,
  });

  await app.listen({ port, host });
  console.log(`[noteloo-api] listening on http://${host}:${port}`);
}

start().catch((err) => {
  console.error('[noteloo-api] failed to start:', err);
  process.exit(1);
});
