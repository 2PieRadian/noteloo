import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema.js';

export type DrizzleDb = ReturnType<typeof drizzle<typeof schema>>;

export function createDatabaseClient(databaseUrl?: string): {
  db: DrizzleDb | null;
  close: () => Promise<void>;
} {
  if (!databaseUrl) {
    return {
      db: null,
      close: async () => {},
    };
  }
  const client = postgres(databaseUrl, {
    max: 10,
    idle_timeout: 20,
    connect_timeout: 10,
  });
  const db = drizzle(client, { schema });
  return {
    db,
    close: async () => {
      await client.end();
    },
  };
}
