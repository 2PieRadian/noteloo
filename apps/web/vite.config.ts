import { createReadStream, existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname, resolve, sep } from 'node:path';
import { sentryVitePlugin } from '@sentry/bundler-plugins/vite';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const require = createRequire(import.meta.url);
const postcssConfigPath = resolve(__dirname, 'postcss.config.cjs');
delete require.cache[postcssConfigPath];
const postcssConfig = require(postcssConfigPath) as { plugins: unknown[] };

/**
 * Serves files under `public/samples/` with full percent-decoding (e.g. `%23` -> `#`
 * for SFZ sample names like `D#1v8.wav` and `F#4v12.wav`) so Vite's dev/preview
 * static middleware never falls through to SPA `index.html`.
 */
function publicSamplesDecodePlugin(): Plugin {
  const samplesRoot = resolve(__dirname, 'public', 'samples');
  const mimeByExt: Record<string, string> = {
    '.wav': 'audio/wav',
    '.mp3': 'audio/mpeg',
    '.flac': 'audio/flac',
    '.ogg': 'audio/ogg',
    '.sfz': 'text/plain; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
  };

  const handleRequest = (
    req: { url?: string; method?: string },
    res: {
      statusCode: number;
      setHeader(name: string, value: string | number): void;
      end(chunk?: string): void;
    },
    next: () => void,
  ) => {
    const rawUrl = req.url?.split('?')[0];
    if (!rawUrl || !rawUrl.startsWith('/samples/')) {
      next();
      return;
    }

    let decodedRel: string;
    try {
      decodedRel = decodeURIComponent(rawUrl.slice('/samples/'.length));
    } catch {
      next();
      return;
    }

    const absPath = resolve(samplesRoot, decodedRel);
    if (absPath !== samplesRoot && !absPath.startsWith(samplesRoot + sep)) {
      res.statusCode = 403;
      res.end('Forbidden');
      return;
    }

    if (!existsSync(absPath) || !statSync(absPath).isFile()) {
      next();
      return;
    }

    const stat = statSync(absPath);
    const contentType = mimeByExt[extname(absPath).toLowerCase()] ?? 'application/octet-stream';
    res.statusCode = 200;
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Length', stat.size);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');

    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    createReadStream(absPath).pipe(res as unknown as NodeJS.WritableStream);
  };

  return {
    name: 'noteloo-public-samples-decode',
    configureServer(server) {
      server.middlewares.use((req, res, next) => handleRequest(req, res, next));
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => handleRequest(req, res, next));
    },
  };
}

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
    css: {
      postcss: postcssConfig as never,
    },
    plugins: [
      publicSamplesDecodePlugin(),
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
