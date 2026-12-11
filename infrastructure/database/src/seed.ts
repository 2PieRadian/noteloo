import { BUILTIN_PRESETS } from '@noteloo/shared';
import { createDatabaseClient } from './client.js';
import { visualizerPresets } from './schema.js';

async function main(): Promise<void> {
  const url = process.env['DATABASE_URL'];
  if (!url) {
    console.log('[seed] DATABASE_URL not set; skipping remote Postgres seed.');
    return;
  }
  const { db, close } = createDatabaseClient(url);
  if (!db) return;
  try {
    for (const preset of BUILTIN_PRESETS) {
      await db
        .insert(visualizerPresets)
        .values({
          name: preset.name,
          description: preset.description,
          category: preset.category,
          isPublic: true,
          downloads: preset.downloads,
          scene: preset.scene,
        })
        .onConflictDoNothing();
    }
    console.log('[seed] Seeded built-in Noteloo visualizer presets.');
  } finally {
    await close();
  }
}

main().catch((err) => {
  console.error('[seed] Failed:', err);
  process.exit(1);
});
