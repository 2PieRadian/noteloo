import { resolve } from 'node:path';
import { sentryVitePlugin } from '@sentry/bundler-plugins/vite';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const webEnv = loadEnv(mode, __dirname, '');
  const rootEnv = loadEnv(mode, resolve(__dirname, '../..'), '');

  for (const [key, value] of Object.entries(rootEnv)) {
    if (key.startsWith('VITE_') && !process.env[key] && !webEnv[key] && value) {
      process.env[key] = value;
    }
  }

  const apiUrl =
    process.env['VITE_API_URL'] || webEnv['VITE_API_URL'] || rootEnv['VITE_API_URL'] || 'http://localhost:4000';
  const sentryAuthToken =
    process.env['SENTRY_AUTH_TOKEN'] || webEnv['SENTRY_AUTH_TOKEN'] || rootEnv['SENTRY_AUTH_TOKEN'];
  const sentryRelease =
    process.env['VITE_SENTRY_RELEASE'] || webEnv['VITE_SENTRY_RELEASE'] || rootEnv['VITE_SENTRY_RELEASE'];
  const uploadSourcemaps = mode === 'production' && Boolean(sentryAuthToken);

  return {
    plugins: [
      react(),
      // Sentry Vite plugin must come after all other plugins
      ...(uploadSourcemaps
        ? [
            sentryVitePlugin({
              org: 'noteloo',
              project: 'noteloo-frontend',
              authToken: sentryAuthToken,
              sourcemaps: {
                delete: true,
              },
              ...(sentryRelease ? { release: { name: sentryRelease } } : {}),
            }),
          ]
        : []),
    ],
    server: {
      port: 5173,
      proxy: {
        '/api': {
          target: apiUrl,
          changeOrigin: true,
        },
      },
    },
    build: {
      target: 'es2022',
      sourcemap: uploadSourcemaps ? 'hidden' : true,
    },
  };
});
