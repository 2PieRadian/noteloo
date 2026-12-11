import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@noteloo/shared': resolve(__dirname, 'packages/shared/src/index.ts'),
      '@noteloo/midi-engine': resolve(__dirname, 'packages/midi-engine/src/index.ts'),
      '@noteloo/audio-engine': resolve(__dirname, 'packages/audio-engine/src/index.ts'),
      '@noteloo/effects-engine': resolve(__dirname, 'packages/effects-engine/src/index.ts'),
      '@noteloo/visual-engine': resolve(__dirname, 'packages/visual-engine/src/index.ts'),
      '@noteloo/editor-core': resolve(__dirname, 'packages/editor-core/src/index.ts'),
      '@noteloo/render-engine': resolve(__dirname, 'packages/render-engine/src/index.ts'),
      '@noteloo/database': resolve(__dirname, 'infrastructure/database/src/index.ts'),
      '@noteloo/storage': resolve(__dirname, 'infrastructure/storage/src/index.ts'),
    },
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
});
